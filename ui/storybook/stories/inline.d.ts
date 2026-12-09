// A stylesheet imported with `?inline` arrives as its text and is not applied to the page. The
// stories of one interface use it to put that interface's stylesheet on the page for themselves only.
declare module "*.css?inline" {
  const text: string;
  export default text;
}
