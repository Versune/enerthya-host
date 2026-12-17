import {
  parseServiceCatalog,
  SERVICE_TEMPLATES,
  type ServiceTemplate,
} from "@enerthya/core/templates";

/** The catalog published by cdn.enerthya.website. */
export const SERVICE_TEMPLATES_URL = "https://cdn.enerthya.website/enerthya-host/templates";

const MAX_BYTES = 256_000;

/**
 * The shipped templates plus whatever the CDN does not already provide. A CDN
 * entry for the same id wins (the catalog can update an image); templates that
 * exist only in the panel are still shown while the CDN catch up.
 */
function withShippedTemplates(catalog: readonly ServiceTemplate[]): ServiceTemplate[] {
  const byId = new Map(catalog.map((template) => [template.id, template]));
  for (const shipped of SERVICE_TEMPLATES) {
    if (!byId.has(shipped.id)) byId.set(shipped.id, shipped);
  }
  return [...byId.values()];
}

/**
 * The templates an operator can create. The CDN is asked first. A missing
 * answer, a non-catalog body, or a template this panel would refuse to run
 * keeps the templates shipped with the panel, so an install with no network
 * still has them; a valid answer is merged with them so a template added to
 * the panel is visible before the CDN publishes it.
 */
export async function loadServiceTemplates(): Promise<readonly ServiceTemplate[]> {
  try {
    const response = await fetch(SERVICE_TEMPLATES_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return SERVICE_TEMPLATES;
    const text = await response.text();
    if (text.length > MAX_BYTES) return SERVICE_TEMPLATES;
    const catalog = parseServiceCatalog(JSON.parse(text));
    return catalog ? withShippedTemplates(catalog) : SERVICE_TEMPLATES;
  } catch {
    return SERVICE_TEMPLATES;
  }
}
