import { dotMatrix } from "@enerthya/core/dot-matrix";

/** The error code on a dot-matrix display, the way the machine would show it. */
export function DotCode({ code }: { code: string }) {
  const { width, height, lit, unlit } = dotMatrix(code);
  return (
    <svg className="dot-code" viewBox={`-0.5 -0.5 ${width} ${height}`} role="img">
      <title>{`Error ${code}`}</title>
      <path className="dot-code__off" d={unlit} />
      <path className="dot-code__on" d={lit} />
    </svg>
  );
}
