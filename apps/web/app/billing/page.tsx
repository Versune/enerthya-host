"use client";

import { useCallback, useEffect, useState } from "react";

type State = {
  plan: "starter" | "pro" | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

const PLANS = [
  {
    id: "starter" as const,
    name: "Starter",
    price: "R$ 49",
    description: "Para projetos individuais que começam.",
    features: ["1 servidor", "Projetos ilimitados", "Backups diários", "Suporte por e-mail"],
  },
  {
    id: "pro" as const,
    name: "Pro",
    price: "R$ 149",
    description: "Para equipes que dependem do ambiente no dia a dia.",
    features: [
      "Até 5 servidores",
      "Projetos ilimitados",
      "Backups mais frequentes",
      "Suporte prioritário",
    ],
  },
];

export default function BillingPage() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/billing/subscription", { cache: "no-store" });
    if (!response.ok) {
      setError("Não foi possível carregar o plano.");
      return;
    }
    setState((await response.json()) as State);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function checkout(plan: "starter" | "pro") {
    setBusy(plan);
    setError(null);
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const body = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !body.url) {
        setError(body.error ?? "Não foi possível iniciar o checkout.");
        setBusy(null);
        return;
      }
      window.location.href = body.url;
    } catch {
      setError("Não foi possível iniciar o checkout.");
      setBusy(null);
    }
  }

  async function portal() {
    setBusy("portal");
    const response = await fetch("/api/billing/portal", { method: "POST" });
    const body = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !body.url) {
      setError(body.error ?? "Não foi possível abrir o portal.");
      setBusy(null);
      return;
    }
    window.location.href = body.url;
  }

  const canceled =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("canceled") === "1";

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-2xl font-semibold">Planos</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Pagamento mensal, cancelado quando quiser. O plano fica registrado no servidor depois do
        pagamento.
      </p>

      {canceled ? (
        <p className="mt-6 rounded-md border border-border px-4 py-3 text-sm">
          Checkout cancelado. Nada foi cobrado.
        </p>
      ) : null}

      {error ? <p className="mt-6 text-sm text-destructive">{error}</p> : null}

      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {PLANS.map((plan) => {
          const current = state?.plan === plan.id;
          return (
            <section key={plan.id} className="rounded-lg border border-border p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-medium">{plan.name}</h2>
                {current ? (
                  <span className="rounded bg-muted px-2 py-1 text-xs">
                    Plano atual ({state?.status})
                  </span>
                ) : null}
              </div>
              <p className="mt-3 text-3xl font-semibold">
                {plan.price}
                <span className="text-sm font-normal text-muted-foreground">/mês</span>
              </p>
              <p className="mt-2 text-sm text-muted-foreground">{plan.description}</p>
              <ul className="mt-4 space-y-2 text-sm">
                {plan.features.map((feature) => (
                  <li key={feature}>· {feature}</li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy !== null || current}
                onClick={() => void checkout(plan.id)}
                className="mt-6 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
              >
                {busy === plan.id
                  ? "Redirecionando…"
                  : current
                    ? "Plano atual"
                    : `Assinar ${plan.name}`}
              </button>
            </section>
          );
        })}
      </div>

      {state?.plan ? (
        <div className="mt-8 flex flex-wrap items-center gap-4 rounded-lg border border-border p-4 text-sm">
          <span>
            Você está no plano <strong>{state.plan}</strong> ({state.status}).
            {state.currentPeriodEnd
              ? ` Próxima cobrança em ${new Date(state.currentPeriodEnd).toLocaleDateString("pt-BR")}.`
              : ""}
            {state.cancelAtPeriodEnd ? " A assinatura termina no fim do período." : ""}
          </span>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void portal()}
            className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50"
          >
            {busy === "portal" ? "Abrindo…" : "Gerenciar assinatura"}
          </button>
        </div>
      ) : null}
    </main>
  );
}
