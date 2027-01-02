import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { prepareDeskExtraImage } from "@/lib/draft-desk-images";
import { validateExtraImages } from "@/lib/draft-desk-server";

test("extra images reject invalid shape, count and URLs", () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const prefix = "https://stub.supabase.test/storage/v1/object/public/social-images/";
  const img = {url:prefix+"a.jpg",thumb:prefix+"t.jpg"};
  assert.deepEqual(validateExtraImages([img]),[img]);
  for (const value of [null, {}, [img,img,img,img], [{...img,url:"http://example.test/a"}],
    [{...img,thumb:"https://other.test/a"}], [{url:img.url}]])
    assert.throws(()=>validateExtraImages(value));
});
test("text card keeps its full aspect ratio and produces a thumbnail", async () => {
  const svg = Buffer.from('<svg width="1080" height="1350"><rect width="1080" height="1350" fill="white"/><text x="5" y="20" font-size="16">TOP</text><text x="5" y="1340" font-size="16">BOTTOM</text></svg>');
  const input = await sharp(svg).png().toBuffer();
  const {full,thumb} = await prepareDeskExtraImage(input);
  const a = await sharp(full).metadata(), b = await sharp(thumb).metadata();
  assert.equal(a.width,1080); assert.equal(a.height,1350);
  assert.equal(b.width,200);
  const wide = await prepareDeskExtraImage(await sharp({create:{width:1600,height:800,channels:3,background:"white"}}).png().toBuffer());
  const m = await sharp(wide.full).metadata();
  assert.equal(m.width,1080); assert.equal(m.height,540);
});
