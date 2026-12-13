// The test HTTP listener preassigns the role. Only the account reference is
// supplied here; OperationHost reads and submits the election over HTTP.
import { createComponent } from "solid-js";
import { render } from "solid-js/web";
import { OperationHost } from "../remote/organizer/operation-host.tsx";

const reference = decodeURIComponent(location.hash.slice(1));
render(
  () =>
    createComponent(OperationHost, {
      reference: () => Promise.resolve(reference),
      assigned: () => {},
    }),
  document.body,
);
