// Local HTTP test host for an already authenticated organizer. Each listener
// binds a single principal and reference before dispatching reads and writes.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Fields } from "../remote/fields.ts";
import { manageFormat2, readOperation, type ManageFormat2 } from "../remote/organizer/format2.ts";
import { isOperation } from "../remote/organizer/logic/operation.ts";
import type { Operation } from "../remote/organizer/operation-port.ts";
import { fieldsOf } from "./helpers.ts";

interface Endpoint {
  url: string;
  operation(): Promise<Operation | null>;
}
interface PlatformManagement {
  registrar: Endpoint;
  operator: Endpoint;
  close(): Promise<void>;
}

async function assignedRoute(
  resolve: ManageFormat2,
  issuer: string,
  action: Operation["action"],
  reference: string,
): Promise<Endpoint & { close(): Promise<void> }> {
  const actor = { issuer, subject: action };
  const path = "/manage/api/" + action;
  async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" && req.url === "/manage/operation") {
      const operation = await readOperation(resolve, actor, reference);
      res
        .writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ operation }));
    } else if (req.method === "POST" && req.url === path) {
      await manageFormat2(req, res, resolve, actor, action, reference);
    } else {
      res.writeHead(404).end();
    }
  }
  const server = createServer((req, res) => {
    void dispatch(req, res).catch(() => res.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  return {
    url: origin + path,
    async operation() {
      const response = await fetch(origin + "/manage/operation");
      assert.equal(response.status, 200);
      const body = fieldsOf(await response.json());
      assert.deepEqual(Object.keys(body), ["operation"]);
      const operation = body["operation"];
      assert(operation === null || isOperation(operation));
      return operation;
    },
    close: () => server[Symbol.asyncDispose](),
  };
}

export async function startPlatformManagement(
  resolve: ManageFormat2,
  issuer: string,
  registrarRef: string,
  operatorRef: string,
): Promise<PlatformManagement> {
  const registrar = await assignedRoute(resolve, issuer, "replace", registrarRef);
  try {
    const operator = await assignedRoute(resolve, issuer, "finish", operatorRef);
    return {
      registrar,
      operator,
      async close() {
        await Promise.all([registrar.close(), operator.close()]);
      },
    };
  } catch (error) {
    await registrar.close();
    throw error;
  }
}

export async function postOperation(
  url: string,
  input: object,
  status: number,
  match?: string,
): Promise<Fields> {
  const headers = {
    "Content-Type": "application/json",
    Origin: new URL(url).origin,
    ...(match === undefined ? {} : { "If-Match": match }),
  };
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(input) });
  const text = await response.text();
  assert.equal(response.status, status, text.slice(0, 160));
  return fieldsOf(JSON.parse(text));
}
