import ssh2 from "ssh2";

/**
 * A deploy key per application: the private half is encrypted at rest and only
 * the worker uses it to clone; the public half is what an operator pastes into
 * the repository as a read-only deploy key.
 */
export type DeployKey = { privateKey: string; publicKey: string };

/**
 * About one ed25519 key in 360 that ssh2 generates cannot be read back, by ssh2
 * or by OpenSSH. Such a key would be stored and never clone anything, so each
 * one is parsed before it is used.
 */
export function generateDeployKey(
  comment = "enerthya-host",
  generate: () => { private: string; public: string } = () =>
    ssh2.utils.generateKeyPairSync("ed25519"),
): DeployKey {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const pair = generate();
    if (ssh2.utils.parseKey(pair.private) instanceof Error) continue;
    return { privateKey: pair.private, publicKey: `${pair.public} ${comment}` };
  }
  throw new Error("Could not generate a usable SSH key.");
}

/** Rebuilds the public half from the stored private key. */
export function publicKeyFromPrivate(privateKey: string, comment = "enerthya-host"): string | null {
  const parsed = ssh2.utils.parseKey(privateKey);
  if (parsed instanceof Error) return null;
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  const ssh = key?.getPublicSSH();
  if (!ssh) return null;
  return `${key?.type} ${ssh.toString("base64")} ${comment}`;
}
