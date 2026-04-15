import type { APIRoute } from "astro";
import { getDb } from "emdash/runtime";

export const prerender = false;

export const POST: APIRoute = async ({ params }) => {
	const id = params.id;
	if (!id) {
		return Response.json({ error: "Missing tool id" }, { status: 400 });
	}

	try {
		const db = (await getDb()) as import("kysely").Kysely<
			Record<string, Record<string, unknown>>
		>;

		// Read current count first so we can handle NULL safely
		const current = await db
			.selectFrom("ec_tools")
			.select("vote_count")
			.where("id", "=", id)
			.executeTakeFirst();

		if (!current) {
			return Response.json({ error: "Tool not found" }, { status: 404 });
		}

		const newCount = ((current.vote_count as number | null) ?? 0) + 1;

		await db
			.updateTable("ec_tools")
			.set({ vote_count: newCount })
			.where("id", "=", id)
			.execute();

		return Response.json({ voteCount: newCount });
	} catch (err) {
		console.error("Vote error:", err);
		return Response.json({ error: "Failed to record vote" }, { status: 500 });
	}
};
