import { readFileSync } from "fs";

import { parse } from "csv-parse/sync";

const CSV_PATH = "/Volumes/External/DevExteralHD/Nocode review/emdash/assets/templates/Platform-Grid view.csv";
const BASE_URL = "http://localhost:4322";

const RE_SESSION_COOKIE = /astro-session=[^;]+/;
const RE_NON_ALPHANUM = /[^a-z0-9]+/g;
const RE_LEADING_TRAILING_DASHES = /^-+|-+$/g;

const raw = readFileSync(CSV_PATH, "utf-8");
const records = parse(raw, { columns: true, skip_empty_lines: true, bom: true }) as Record<string, string>[];

// Get a session via dev bypass
async function getSession(): Promise<string> {
	const res = await fetch(`${BASE_URL}/_emdash/api/auth/dev-bypass?redirect=/`, {
		redirect: "manual",
	});
	const cookies = res.headers.get("set-cookie") ?? "";
	const sessionMatch = cookies.match(RE_SESSION_COOKIE);
	if (!sessionMatch) throw new Error("No session cookie from dev bypass");
	return sessionMatch[0];
}

function slugify(name: string): string {
	return name
		.toLowerCase()
		.replace(RE_NON_ALPHANUM, "-")
		.replace(RE_LEADING_TRAILING_DASHES, "")
		.slice(0, 63);
}

function mapStatus(status: string): "published" | "draft" {
	return status?.trim().toLowerCase() === "reviewed" ? "published" : "draft";
}

function parseBoolean(val: string): boolean {
	return val?.trim().toLowerCase() === "yes" || val?.trim().toLowerCase() === "true";
}

async function createTool(record: Record<string, string>, sessionCookie: string): Promise<void> {
	const name = record["Name"]?.trim();
	if (!name || name === "Short text") return; // skip bad rows

	const slug = slugify(name);
	const status = mapStatus(record["Status"] ?? "");

	const body = {
		slug,
		status,
		data: {
			title: name,
			website: record["Website"]?.trim() || null,
			affiliate_link: record["Affiliate links"]?.trim() || null,
			overview: record["Overview"]?.trim() || null,
			problem_solved: record["What problem is it solving"]?.trim() || null,
			pros: record["Pros"]?.trim() || null,
			cons: record["Cons"]?.trim() || null,
			rating_overall: record["OverallRating"] ? parseInt(record["OverallRating"]) : null,
			rating_usability: record["Usability"] ? parseInt(record["Usability"]) : null,
			rating_value: record["Value for Money"] ? parseInt(record["Value for Money"]) : null,
			features: record["Features"]?.trim() || null,
			cost: record["Cost"]?.trim() || null,
			free_tier: parseBoolean(record["Free tier?"] ?? ""),
			free_for_nonprofits: parseBoolean(record["Free for Nonprofits"] ?? ""),
			featured: parseBoolean(record["Featured"] ?? ""),
			vote_count: 0,
		},
	};

	const res = await fetch(`${BASE_URL}/_emdash/api/content/tools`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-EmDash-Request": "1",
			Cookie: sessionCookie,
		},
		body: JSON.stringify(body),
	});

	if (!res.ok) {
		const text = await res.text();
		console.error(`Failed to create "${name}": ${res.status} ${text}`);
		return;
	}

	console.log(`Created: ${name} (${status})`);
}

async function run() {
	console.log("Getting session via dev bypass...");
	const sessionCookie = await getSession();
	console.log("Session obtained.\n");

	let success = 0;
	let failed = 0;

	for (const record of records) {
		try {
			await createTool(record, sessionCookie);
			success++;
		} catch (err) {
			console.error(`Error processing row:`, err);
			failed++;
		}
	}

	console.log(`\nDone. ${success} created, ${failed} failed.`);
}

run().catch(console.error);
