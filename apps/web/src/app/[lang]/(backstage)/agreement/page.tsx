import type { Metadata } from "next";

import AgreementForm from "@/components/AgreementForm";
import AgreementText from "@/components/AgreementText";
import Link from "@/components/LocaleLink";
import { Contained } from "@/components/Width";
import { agreementOf, creator, offerSha256 } from "@/lib/agreement/store";
import { signInHref } from "@/lib/auth-return";
import { pageLang } from "@/lib/lang-server";
import { currentSession } from "@/lib/session";

export const metadata: Metadata = { title: "Voice actor agreement · Spoken" };

// Per person, and it changes the moment they accept or withdraw.
export const dynamic = "force-dynamic";

/** Only a path on this site, so the link cannot send an actor somewhere else once they accept. */
function nextPath(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : null;
}

/**
 * The voice actors' agreement: anyone can read it, and anyone signed in can accept it. Uploads
 * send an actor here before their first recording (`/api/recordings`); they can also come on
 * their own, from an invite or their profile.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const lang = await pageLang(params);
  const next = nextPath((await searchParams).next);
  const party = creator();
  const session = await currentSession();
  const { standing, latest } = session ? await agreementOf(session.user.id) : { standing: null, latest: null };

  let action: React.ReactNode;
  if (!party) {
    action = (
      <p className="text-muted-foreground text-sm">
        The agreement cannot be accepted on this site yet: the project&apos;s details are not set.
      </p>
    );
  } else if (!session) {
    action = (
      <p className="text-sm">
        <Link href={signInHref("/agreement")} className="underline underline-offset-4">
          Sign in
        </Link>{" "}
        to accept the agreement.
      </p>
    );
  } else {
    action = (
      <AgreementForm
        sha256={offerSha256(party, lang)}
        lang={lang}
        email={session.user.email}
        defaultCredit={session.user.name ?? ""}
        standing={standing}
        latest={latest}
        next={next}
      />
    );
  }

  return (
    <main className="pt-6 pb-36">
      <Contained>
        <h1 className="mb-2 text-xl font-semibold">Voice actor agreement</h1>
        <p className="text-muted-foreground mb-6 max-w-2xl text-sm">
          Every voice actor accepts this before their first upload. It says what the project may do with your
          recordings, that it will never use them for AI, and how to leave. Both of you get a copy by email.
        </p>
        {party ? (
          <AgreementText creator={party} lang={lang} talent={standing ?? undefined} />
        ) : null}
        <div className="mt-6">{action}</div>
      </Contained>
    </main>
  );
}
