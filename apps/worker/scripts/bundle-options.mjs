/**
 * How the worker is bundled, shared with the test that proves the bundle can
 * open an SSH connection.
 *
 * Deployments to a remote server go through ssh2, so it ships in the bundle. Its
 * native addon and `cpu-features` are optional accelerators: ssh2 requires each
 * one inside a try and falls back to Node's own crypto, so they are left out
 * instead of replacing the whole package.
 */
export const bundleOptions = {
  bundle: true,
  platform: "node",
  format: "cjs",
  // The email template is JSX; the automatic runtime keeps React out of scope.
  jsx: "automatic",
  target: "node24",
  sourcemap: false,
  minify: false,
  legalComments: "none",
  external: ["*.node", "cpu-features"],
};
