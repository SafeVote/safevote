import type { en } from "../en/receipt.ts";

export const es: Readonly<Record<keyof typeof en, string>> = {
  language: "Idioma",
  languageName: "Español",
  pageTitle: "Verifica tu comprobante · SafeVote",
  unchecked: "Lean no verificó las siguientes huellas digitales de firmas adicionales.",
  brand: "SafeVote",
  badge: "Prueba sin conexión",
  title: "¿Se contó mi voto?",
  lead: "Compara el comprobante que guardaste con el registro final de la elección. Los archivos se quedan en este dispositivo.",
  election: "Confirma la elección",
  source:
    "Usa los dos códigos que guardaste al configurar la elección o que recibiste de una fuente de confianza. Guárdalos por separado del registro que vas a verificar.",
  pin: "Huella de la definición",
  code: "Código de la elección",
  hint: "Cada código tiene 64 caracteres. Usa solo letras minúsculas (a–f) y dígitos (0–9).",
  files: "Elige los archivos",
  receipt: "Tu comprobante (.json)",
  record: "Registro final (.svt, .svx, .svu)",
  help: "Elige el registro final una sola vez. Se volverá a verificar con cada comprobante.",
  check: "Verificar mi comprobante",
  reset: "Borrar todo",
  another: "Verificar otro comprobante",
  "next.pin": "Corregir la huella de la definición",
  "next.code": "Corregir el código de la elección",
  "next.receipt": "Elegir un comprobante",
  "next.record": "Elegir un registro final",
  "next.check": "Volver a intentarlo",
  cancel: "Cancelar la verificación",
  checking: "Verificando el registro firmado y el recuento…",
  cancelled: "Se canceló la verificación. Puedes volver a intentarlo.",
  selected: "Seleccionada para las contiendas indicadas",
  "selected-empty": "Seleccionada, sin marcas que contar",
  "body.selected":
    "El registro final verificado incluye esta versión de la papeleta en el recuento de las contiendas indicadas.",
  "body.selected-empty":
    "El escrutinio seleccionó esta versión, pero las enmiendas anularon todas sus partes. La papeleta no contribuyó a ninguna contienda.",
  includedContests: "Identificadores de las contiendas:",
  checkpoint: "Punto de control final verificado ({size, number} entradas):",
  counted: "Tu voto se contó",
  excluded: "Tu voto se registró, pero no se contó",
  missing: "No se encontró el código de seguimiento",
  invalid: "Revisa los dos códigos",
  invalidReceipt: "Revisa el archivo del comprobante",
  invalidRecord: "No se pudo verificar el registro",
  mismatch: "El comprobante no coincide",
  unavailable: "No se pudo completar la verificación",
  "body.counted":
    "El registro verificado incluye tu voto en el recuento. El comprobante no revela qué opción elegiste.",
  "body.excluded":
    "Este voto aparece en el registro verificado, pero quedó fuera del recuento. Si volviste a votar, verifica el comprobante más reciente.",
  "body.missing":
    "El registro pasó la verificación, pero no contiene tu código de seguimiento. Conserva los archivos y pide a quien organizó la elección que investigue lo ocurrido.",
  "body.mismatch":
    "Los códigos o la versión del voto no coinciden con los del comprobante. Comprueba que seleccionaste la elección y el comprobante correctos.",
  "body.invalid": "Introduce los dos códigos de 64 caracteres antes de verificar el comprobante.",
  "body.invalidReceipt":
    "Elige el comprobante original en formato JSON que guardaste durante el simulacro. El tamaño máximo es de 4 KB.",
  "body.invalidRecord":
    "Elige el registro firmado completo. El límite es de 16 MiB para archivos .svt y .svx y de 82 MiB para archivos .svu. Revisa los códigos de la elección y vuelve a intentarlo.",
  "body.unavailable":
    "No se pudo completar la lectura de los archivos o la verificación en este dispositivo. Vuelve a intentarlo con los archivos originales. No se puede confirmar el estado del voto.",
  tracker: "Código de seguimiento",
  revision: "Versión del voto <strong>{revision, number}</strong>",
  reason: "Respuesta del verificador",
  limit:
    "Esta herramienta verifica un registro de prueba en formato 2. No puede determinar si existe un registro más reciente.",
};
