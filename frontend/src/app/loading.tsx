import { LoadingState } from "@/components/loading";

export default function Loading() {
  return (
    <main className="flex flex-1 items-center justify-center bg-slate-100">
      <LoadingState label="Loading page" />
    </main>
  );
}
