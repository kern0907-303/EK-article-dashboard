import PerformanceTab from "@/components/PerformanceTab";
import Link from "next/link";
export default function PerformancePage() {
  return <main className="min-h-dvh bg-slate-950 p-4 text-slate-100">
    <Link href="/desk" className="mb-4 inline-block rounded-lg border px-4 py-2">回稿件台</Link>
    <PerformanceTab brandId="brand_c_abl" />
  </main>;
}
