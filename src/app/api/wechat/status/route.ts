import { NextResponse } from "next/server";
import { getWechatConfigStatus } from "@/lib/wechat-server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await getWechatConfigStatus());
}
