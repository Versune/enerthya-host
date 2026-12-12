import type { DeploymentServiceRow } from "@enerthya/db";
import { hasHealthcheck, serviceError, serviceStatusLabel } from "@/lib/deployment-services";

/**
 * The services of one Compose deployment, in the panel's existing list
 * grammar: a name and a note, a status chip, and the failure under the row.
 */
export function DeploymentServiceList({ services }: { services: DeploymentServiceRow[] }) {
  return (
    <ul className="projects" aria-label="Services">
      {services.map((service) => {
        const error = serviceError(service);
        return (
          <li className="project" key={service.service}>
            <div className="project__id">
              <span className="project__name">{service.service}</span>
              <span className="deployment__meta">
                {hasHealthcheck(service) ? "Healthcheck passed" : "No healthcheck recorded"}
              </span>
            </div>
            <ul className="env-chips" aria-label="Status">
              <li className={`env-chip${service.status === "failed" ? " env-chip--failed" : ""}`}>
                {serviceStatusLabel(service.status)}
              </li>
            </ul>
            {error ? <p className="deployment__error project__detail">{error}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
