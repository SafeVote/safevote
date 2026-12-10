// The portal receives public display fields and a single consent operation.
// There is no enrollment, signing or election creation capability here.
export interface ReviewScope {
  readonly definition: string;
  readonly roll: string;
  readonly code: string;
}
export interface ElectionReview extends ReviewScope {
  readonly title: string;
  readonly question: string;
  readonly registrations: readonly { readonly handle: string; readonly style: "east" | "west" }[];
  readonly approved: boolean;
}
export interface ReviewPort {
  read(): ElectionReview;
  approve(scope: ReviewScope): ElectionReview | undefined;
}
export type ResolveReview = (issuer: string, reference: string) => ReviewPort | undefined;
