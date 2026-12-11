// Literal expected edits for the signed title correction and option reorder.
// Version-link bytes come from the independently hashed source definition.
export function amendmentExample(
  index: number,
  position: number,
  stateDigest: string,
  locked: string,
  next: string,
  current: string,
): Record<string, unknown> {
  const link = [
    [3, 0],
    [3, 1, 0],
  ];
  const changed =
    index === 0
      ? [...link, [8, 0, 2, 0, 1]]
      : [...link, [8, 0, 9, 0, 0], [8, 0, 9, 0, 4, 0, 1], [8, 0, 9, 1, 0], [8, 0, 9, 1, 4, 0, 1]];
  const values: unknown[] = [
    [{ uint: String(index + 1) }, { uint: String(index + 2) }],
    [index === 0 ? null : { hex: locked }, { hex: index === 0 ? locked : next }],
  ];
  values.push(
    ...(index === 0
      ? [["Measure", "Corrected measure"]]
      : [
          ["yes", "no"],
          ["yes", "no"],
          ["no", "yes"],
          ["no", "yes"],
        ]),
  );
  return {
    changed,
    definition: current,
    effects: [["city", index === 0 ? "count" : "void"]],
    options:
      index === 0
        ? []
        : [
            [0, 0, "yes", "no"],
            [0, 1, "no", "yes"],
          ],
    position,
    stage: "pre-close",
    state: index + 1,
    stateDigest,
    values,
    version: index + 2,
  };
}
