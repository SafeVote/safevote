// Only the host supplies input and output. No account codes in output.
import type { RoleDialog, RoleResult } from "../../remote/organizer/handover.ts";
import type { Role } from "../../remote/organizer/succession.ts";

export function roleTerminal(prompt: (text: string) => Promise<string>): RoleDialog {
  return {
    reference: (role) => prompt("Paste the new " + role + " account code. Input stays hidden."),
    async confirm(action, role) {
      const command = action + " " + role;
      const scope = role === "operator" ? "closing and tally downloads" : "key replacement";
      const effect =
        action === "revoke"
          ? "This account will permanently lose access to " + scope + "."
          : "Verify the new account independently before granting access to " + scope + ".";
      return (await prompt("Type " + command + " to confirm. " + effect)) === command;
    },
  };
}

export function roleMessage(result: RoleResult, role: Role): string {
  const messages: Record<RoleResult, string> = {
    assigned: "Assigned " + role + ". Restarting the poll.",
    revoked: "Revoked " + role + ". Work already started may finish.",
    unchanged: "Role unchanged.",
  };
  return messages[result];
}

export function roleCommand(text: string): { action: "assign" | "revoke"; role: Role } | undefined {
  const [action, role, extra] = text.split(" ");
  if (
    extra !== undefined ||
    (action !== "assign" && action !== "revoke") ||
    (role !== "registrar" && role !== "operator")
  )
    return undefined;
  return { action, role };
}
