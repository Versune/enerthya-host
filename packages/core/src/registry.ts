/** Credentials one image pull presents to its registry. */
export type RegistryAuth = {
  username: string;
  password: string;
  /** The address the Docker daemon expects for this registry. */
  serveraddress: string;
};

/**
 * The registry an image reference names. Docker Hub is the default for a bare
 * name like `nginx` or `owner/app`, and its auth server address is the legacy
 * index URL rather than a hostname.
 */
export function registryServerAddress(image: string): string {
  const reference = image.trim().replace(/^docker:\/\//i, "");
  const slash = reference.indexOf("/");
  if (slash === -1) return "https://index.docker.io/v1/";
  const first = reference.slice(0, slash);
  if (first.includes(".") || first.includes(":") || first === "localhost") return first;
  return "https://index.docker.io/v1/";
}
