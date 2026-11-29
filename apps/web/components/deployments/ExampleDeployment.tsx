"use client";

import type { DeploymentStatus } from "@enerthya/db";
import { Button } from "@enerthya/ui/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export type ExampleAttempt = {
  id: string;
  status: DeploymentStatus;
  error: string | null;
  createdAt: string;
};

const STEPS = [
  { status: "queued", label: "Queue" },
  { status: "building", label: "Pull image" },
  { status: "deploying", label: "Start container" },
  { status: "healthcheck", label: "Health check" },
  { status: "running", label: "Ready" },
] as const;

const STATUS: Record<DeploymentStatus, string> = {
  queued: "Waiting for the deploy worker…",
  building: "Pulling the NGINX image…",
  deploying: "Starting the example container…",
  healthcheck: "Checking the HTTP response…",
  running: "The example passed its health check.",
  failed: "The deploy failed.",
  cancelled: "The deploy was cancelled.",
  rolled_back: "The example deployment was replaced.",
};

function inProgress(status: DeploymentStatus | undefined) {
  return (
    status === "queued" ||
    status === "building" ||
    status === "deploying" ||
    status === "healthcheck"
  );
}

async function readAttempt(url: string, init?: RequestInit): Promise<ExampleAttempt | null> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    deployment?: ExampleAttempt | null;
  };
  if (!response.ok) throw new Error(body.error ?? `The panel answered ${response.status}.`);
  return body.deployment ?? null;
}

export function ExampleDeployment({
  organizationId,
  initial,
  canDeploy,
}: {
  organizationId: string;
  initial: ExampleAttempt | null;
  canDeploy: boolean;
}) {
  const search = `?organization=${encodeURIComponent(organizationId)}`;
  const url = `/api/deployments/example${search}`;
  const queryKey = ["example-deployment", organizationId];
  const client = useQueryClient();
  const router = useRouter();

  const {
    data: attempt,
    dataUpdatedAt,
    error: statusError,
  } = useQuery({
    queryKey,
    queryFn: ({ signal }) => readAttempt(url, { signal }),
    initialData: initial,
    refetchInterval: ({ state }) => (inProgress(state.data?.status) ? 2_000 : false),
  });

  const deploy = useMutation({
    onMutate: () => client.cancelQueries({ queryKey }),
    mutationFn: () =>
      readAttempt(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previousId: attempt?.id ?? null }),
      }),
    onSuccess: (next) => client.setQueryData(queryKey, next),
    onError: () => void client.invalidateQueries({ queryKey }),
  });

  const status = attempt?.status;
  useEffect(() => {
    if (status && !inProgress(status) && status !== initial?.status) router.refresh();
  }, [status, initial?.status, router]);

  const activeStep = STEPS.findIndex((step) => step.status === status);
  const retryQueue =
    attempt?.status === "queued" &&
    (deploy.isError || dataUpdatedAt - new Date(attempt.createdAt).getTime() >= 15_000);
  const canStart =
    canDeploy && (!status || retryQueue || (!inProgress(status) && status !== "running"));

  return (
    <section className="empty example-deployment" aria-labelledby="example-deployment-title">
      <div className="example-deployment__content">
        <h2 id="example-deployment-title" className="example-deployment__title">
          Deploy an example app
        </h2>
        {!status ? (
          <p>Try your first deploy with an NGINX image and an HTTP health check.</p>
        ) : null}
        {activeStep >= 0 ? (
          <ol className="example-deployment__steps" aria-label="Deployment progress">
            {STEPS.map(({ status: step, label }, index) => (
              <li
                key={step}
                aria-current={index === activeStep ? "step" : undefined}
                data-reached={index <= activeStep}
              >
                {label}
              </li>
            ))}
          </ol>
        ) : null}
        <div role="status">
          {deploy.isPending ? (
            <p>Checking the worker and container runtime…</p>
          ) : status ? (
            <p>{STATUS[status]}</p>
          ) : null}
        </div>
        {attempt?.error ? (
          <p className="deployment__error">
            {attempt.error} See the deployment log before retrying.
          </p>
        ) : null}
        {deploy.error || statusError ? (
          <p role="alert">{(deploy.error ?? statusError)?.message}</p>
        ) : null}
      </div>
      {canStart || attempt ? (
        <div className="example-deployment__actions">
          {canStart ? (
            <Button
              className="overview__button"
              type="button"
              disabled={deploy.isPending}
              onClick={() => deploy.mutate()}
            >
              {deploy.isPending
                ? "Checking worker…"
                : retryQueue
                  ? "Retry queue"
                  : status
                    ? "Retry deploy"
                    : "Deploy example app"}
            </Button>
          ) : null}
          {status === "running" ? (
            <Button asChild className="overview__button">
              <a href={`/api/deployments/example/preview${search}`}>Open example app</a>
            </Button>
          ) : null}
          {attempt ? (
            <Button asChild className="overview__button" variant="outline">
              <Link href={`/deployments#deployment-${attempt.id}`}>View deployment log</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
