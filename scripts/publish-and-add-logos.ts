import { readFileSync, writeFileSync } from "fs";

const BASE_URL = "http://localhost:4322";
const RE_SESSION_COOKIE = /astro-session=[^;]+/;

async function getSession(): Promise<string> {
	const res = await fetch(`${BASE_URL}/_emdash/api/auth/dev-bypass?redirect=/`, {
		redirect: "manual",
	});
	const cookies = res.headers.get("set-cookie") ?? "";
	const match = cookies.match(RE_SESSION_COOKIE);
	if (!match) throw new Error("No session cookie from dev bypass");
	return match[0];
}

async function fetchToolsByStatus(session: string, status: string): Promise<Array<{ id: string; slug: string; data: Record<string, unknown> }>> {
	const tools: Array<{ id: string; slug: string; data: Record<string, unknown> }> = [];
	let cursor: string | undefined;

	while (true) {
		const url = new URL(`${BASE_URL}/_emdash/api/content/tools`);
		url.searchParams.set("limit", "100");
		url.searchParams.set("status", status);
		if (cursor) url.searchParams.set("cursor", cursor);

		const res = await fetch(url.toString(), {
			headers: { "X-EmDash-Request": "1", Cookie: session },
		});
		const json = (await res.json()) as { data: { items: Array<{ id: string; slug: string; data: Record<string, unknown> }>; nextCursor?: string } };
		tools.push(...json.data.items);
		if (!json.data.nextCursor) break;
		cursor = json.data.nextCursor;
	}

	return tools;
}

async function getAllTools(session: string): Promise<Array<{ id: string; slug: string; data: Record<string, unknown> }>> {
	const [published, drafts] = await Promise.all([
		fetchToolsByStatus(session, "published"),
		fetchToolsByStatus(session, "draft"),
	]);
	return [...published, ...drafts];
}

async function publishTool(id: string, session: string): Promise<void> {
	const res = await fetch(`${BASE_URL}/_emdash/api/content/tools/${id}`, {
		method: "PUT",
		headers: {
			"Content-Type": "application/json",
			"X-EmDash-Request": "1",
			Cookie: session,
		},
		body: JSON.stringify({ status: "published" }),
	});
	if (!res.ok) {
		const text = await res.text();
		throw new Error(`${res.status} ${text}`);
	}
}

async function fetchLogo(domain: string): Promise<ArrayBuffer | null> {
	// Try Clearbit first (higher quality)
	try {
		const res = await fetch(`https://logo.clearbit.com/${domain}`, {
			signal: AbortSignal.timeout(8000),
		});
		if (res.ok) {
			const contentType = res.headers.get("content-type") ?? "";
			if (contentType.startsWith("image/")) return await res.arrayBuffer();
		}
	} catch {
		// fall through to Google favicon
	}

	// Fall back to Google favicon service
	try {
		const res = await fetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`, {
			signal: AbortSignal.timeout(8000),
		});
		if (res.ok) return await res.arrayBuffer();
	} catch {
		// nothing
	}

	return null;
}

async function uploadMedia(imageBuffer: ArrayBuffer, filename: string, session: string): Promise<string | null> {
	const form = new FormData();
	const blob = new Blob([imageBuffer], { type: "image/png" });
	form.append("file", blob, filename);

	const res = await fetch(`${BASE_URL}/_emdash/api/media`, {
		method: "POST",
		headers: {
			"X-EmDash-Request": "1",
			"Origin": BASE_URL,
			Cookie: session,
		},
		body: form,
	});

	if (!res.ok) {
		const text = await res.text();
		console.error(`  Upload failed: ${res.status} ${text}`);
		return null;
	}

	const json = (await res.json()) as { data: { item: { id: string } } };
	return json.data.item.id;
}

async function setToolLogo(toolId: string, mediaId: string, session: string): Promise<void> {
	const res = await fetch(`${BASE_URL}/_emdash/api/content/tools/${toolId}`, {
		method: "PUT",
		headers: {
			"Content-Type": "application/json",
			"X-EmDash-Request": "1",
			Cookie: session,
		},
		body: JSON.stringify({ data: { logo: mediaId } }),
	});
	if (!res.ok) {
		const text = await res.text();
		throw new Error(`${res.status} ${text}`);
	}
}

function extractDomain(url: string): string | null {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return null;
	}
}

async function run() {
	console.log("Getting session...");
	const session = await getSession();
	console.log("Session obtained.\n");

	console.log("Fetching all tools...");
	const tools = await getAllTools(session);
	console.log(`Found ${tools.length} tools.\n`);

	let published = 0;
	let logoSuccess = 0;
	let logoFailed = 0;

	for (const tool of tools) {
		const title = (tool.data.title as string) ?? tool.slug;
		const website = tool.data.website as string | null;

		// Publish if draft
		try {
			await publishTool(tool.id, session);
			published++;
		} catch (err) {
			console.error(`  Failed to publish "${title}": ${err}`);
		}

		// Skip if logo already set
		if (tool.data.logo) {
			console.log(`${title}: logo already set — skipping`);
			continue;
		}

		// Fetch and attach logo
		if (!website) {
			console.log(`${title}: no website URL — skipping logo`);
			continue;
		}

		const domain = extractDomain(website);
		if (!domain) {
			console.log(`${title}: invalid URL "${website}" — skipping logo`);
			continue;
		}

		process.stdout.write(`${title} (${domain}): fetching logo... `);
		const imageBuffer = await fetchLogo(domain);
		if (!imageBuffer) {
			console.log("not found");
			logoFailed++;
			continue;
		}

		const mediaId = await uploadMedia(imageBuffer, `${tool.slug}-logo.png`, session);
		if (!mediaId) {
			logoFailed++;
			continue;
		}

		await setToolLogo(tool.id, mediaId, session);
		console.log("done");
		logoSuccess++;
	}

	console.log(`\nDone.`);
	console.log(`  Published: ${published}/${tools.length}`);
	console.log(`  Logos added: ${logoSuccess}, failed/skipped: ${logoFailed}`);
}

run().catch(console.error);
