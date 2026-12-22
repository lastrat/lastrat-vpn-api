import { json } from "../../../lib/helpers.js";
export const dynamic = "force-dynamic";
export async function GET() { return json({ ok: true, service: "lastrat-vpn-api", time: new Date().toISOString() }); }
