import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand";
import { VerifyForm } from "@/modules/hr/verification/verify-form";

export const metadata: Metadata = {
  title: "Verify a Silverkuun staff member",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Public: lets a customer or a bank check that someone really works for Silverkuun. No login. */
export default function VerifyPage() {
  return (
    <main className="min-h-screen bg-neutral-50">
      <header className="bg-ink px-4 py-5 sm:px-8">
        <BrandLogo subtitle="Staff verification" />
      </header>
      <div className="mx-auto max-w-xl px-4 py-8 sm:px-8">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Is this person Silverkuun staff?</h1>
        <p className="mt-2 text-sm text-zinc-700">
          Before you hand over money or documents to someone who says they work for Silverkuun, check them here. Enter their work
          email address, phone number or full name exactly as they gave it.
        </p>
        <div className="mt-6 rounded-xl border border-zinc-200 bg-white p-4 sm:p-6">
          <VerifyForm />
        </div>
        <p className="mt-6 text-xs text-zinc-500">
          We show only enough to confirm who someone is. Contact details are partly hidden, and each connection can make 10 checks a
          minute.
        </p>
      </div>
    </main>
  );
}
