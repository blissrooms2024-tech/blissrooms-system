import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";

/**
 * Plays a private video (维修工单's 报修 / 修前 / 修后). Same as /api/blob — only for someone
 * signed in — but passes the browser's Range request through, because an iPhone won't play a
 * video unless it can ask for one piece at a time.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const u = req.nextUrl.searchParams.get("u");
  if (!u) return NextResponse.json({ success: false, message: "缺少参数" }, { status: 400 });
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return NextResponse.json({ success: false, message: "无效地址" }, { status: 400 });
  }
  // Our own store only (the token is vercel_blob_rw_<storeId>_<secret>), so it's never sent elsewhere.
  const token = process.env.BLOB_READ_WRITE_TOKEN ?? "";
  const storeId = token.split("_")[3]?.toLowerCase();
  if (url.protocol !== "https:" || !url.hostname.endsWith(".vercel-storage.com") || !storeId || !url.hostname.startsWith(`${storeId}.`)) {
    return NextResponse.json({ success: false, message: "无效地址" }, { status: 400 });
  }

  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  const range = req.headers.get("range");
  if (range) headers.range = range;
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok && res.status !== 206) return NextResponse.json({ success: false, message: "文件不存在" }, { status: 404 });

  const out = new Headers({ "cache-control": "private, max-age=3600", "accept-ranges": "bytes" });
  for (const h of ["content-type", "content-length", "content-range", "etag", "last-modified"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new NextResponse(res.body, { status: res.status, headers: out });
}
