import type { PluralForms } from "../../index.ts";
import type { en } from "../en/compare.ts";

export const es: {
  readonly [K in keyof typeof en]: (typeof en)[K] extends string ? string : PluralForms;
} = {
  language: "Idioma",
  languageName: "Español",
  pageTitle: "Comparar registros electorales · SafeVote",
  "brand.name": "SafeVote",
  "brand.badge": "Sin conexión",
  "intro.title": "Compara dos registros electorales",
  "intro.body":
    "Comprueba si dos copias del registro de una elección contienen las mismas entradas firmadas desde la votación hasta el recuento final. Ambos archivos se quedan en este dispositivo.",
  "intro.scope": "Formato 2 · Versión preliminar para desarrollo",
  "election.title": "Datos de la elección",
  "election.help": "Obtén estos datos de una fuente de confianza independiente de ambos registros.",
  "election.original":
    "Si las reglas cambiaron, usa la huella y el código originales de la elección y elige el formato para registros con modificaciones (SVX1).",
  "election.format": "Formato del registro",
  "election.mode": "Tipo de elección",
  "election.choose": "Elige…",
  "election.test": "De prueba",
  "election.live": "Real",
  "election.pin": "Huella de la definición",
  "election.code": "Código de la elección",
  "election.hint": "64 caracteres hexadecimales",
  "election.invalid":
    "Introduce exactamente 64 caracteres. Usa solo dígitos (0–9) y letras de la A a la F.",
  "window.enable": "Verificar cuándo firmaron los testigos (opcional)",
  "window.help":
    "Usa un reloj de confianza. Introduce los tres valores en segundos enteros. El verificador comprueba cuándo firmaron los testigos cada recuento final. Para ello no consulta el reloj de este dispositivo.",
  "window.now": "Hora de referencia (segundos POSIX desde el 1 de enero de 1970 a las 00:00 UTC)",
  "window.maxAge": "Segundos permitidos antes de la hora de referencia",
  "window.futureSkew": "Segundos permitidos después de la hora de referencia",
  "window.invalid":
    "Introduce un número entero entre 0 y 9007199254740991 sin ceros a la izquierda.",
  "window.prompt":
    "Completa los datos de la elección y los tres campos de tiempo. Elige ambos archivos.",
  "window.met": "Ambas copias cumplen el intervalo indicado",
  "window.missed": "No se cumplió el intervalo indicado",
  "window.success":
    "En cada recuento final firmaron suficientes testigos dentro del intervalo indicado. Aun así, podría existir un registro más reciente.",
  "window.failure":
    "Los registros coinciden, pero al menos una copia tiene muy pocas firmas de testigos dentro del intervalo. Revisa la hora de referencia y solicita una copia firmada hace poco.",
  "window.policy":
    "Referencia de {now} segundos POSIX · Se permiten {age} s antes y {skew} s después",
  "window.enough": "Firmaron suficientes testigos dentro del intervalo",
  "window.short": "Faltan firmas de testigos dentro del intervalo",
  "window.counts":
    "Firmas necesarias {needed} · Dentro del intervalo {signed} · Antes {early} · Después {late}",
  "delivery.enable": "Verificar entregas firmadas de dos fuentes",
  "delivery.help":
    "Elige la solicitud que guardaste antes de contactar con las dos fuentes. En ella constan sus claves, un desafío distinto para cada una y el intervalo de tiempo. Obtén cada entrega firmada de la fuente solicitada y respeta el orden de la solicitud.",
  "delivery.request": "Tu solicitud para las dos fuentes (SVR1)",
  "delivery.prompt":
    "La comparación requiere los datos de la elección, la solicitud que guardaste y ambas entregas firmadas.",
  "delivery.success":
    "Ambas fuentes firmaron los registros solicitados dentro del intervalo y cada punto de control final cuenta con suficientes firmas de testigos a tiempo. Podría existir un registro posterior.",
  "delivery.failure":
    "Los registros coinciden. Al menos una entrega o un cuórum final de testigos queda fuera del intervalo. Pide pruebas recientes mediante una nueva solicitud.",
  "delivery.timely": "La fuente firmó dentro del intervalo",
  "delivery.outside": "La fuente firmó fuera del intervalo",
  "delivery.issued": "Fecha de firma de la entrega",
  "delivery.key": "Clave verificada de la fuente (SHA-256)",
  "result.source.policy":
    "La solicitud para las dos fuentes no es válida para esta comparación. Elige el archivo original de la solicitud y comprueba el formato del registro.",
  "result.source.signature":
    "No se pudo verificar una entrega para la fuente, el desafío y la elección solicitados. Comprueba el orden de los archivos y los datos de la elección.",
  "result.source.wire":
    "No se pudo leer uno de los archivos como entrega firmada. Elige la entrega original de cada fuente.",
  "result.source.time": "La hora de una entrega firmada no es válida.",
  "result.source.role":
    "Las claves de las fuentes no cumplen el requisito de separación entre sí y respecto de las autoridades electorales.",
  "delivery.oversize":
    "Una entrega firmada admite hasta 16 MiB de datos de la elección, además de la cabecera con la firma.",
  "source.title": "Registros públicos",
  "source.help": "Elige un archivo de cada fuente. Cada archivo puede ocupar hasta 16 MiB.",
  "source.left": "Primera copia",
  "source.right": "Segunda copia",
  "source.leftLabel": "Primera fuente (opcional)",
  "source.rightLabel": "Segunda fuente (opcional)",
  "source.placeholder": "¿Dónde obtuviste esta copia?",
  "source.empty": "El archivo está vacío. Elige otro.",
  "source.oversize": "Este archivo supera los 16 MiB. Elige un registro más pequeño.",
  "source.local": "Seleccionaste este archivo en este dispositivo el {time, timestamp}",
  "action.compare": "Comparar registros",
  "action.cancel": "Cancelar",
  "action.reset": "Borrar todo",
  "status.editing": "Para empezar, completa los datos de la elección y elige ambos archivos.",
  "status.ready": "Ya puedes verificar las dos copias.",
  "status.checking": "Verificando las firmas y contando de nuevo los votos de ambos registros…",
  "status.cancelled": "Se canceló la comparación. No se guardó ningún resultado.",
  "status.agreed": "Los registros coinciden",
  "status.conflict": "Los historiales firmados difieren",
  "status.incomplete": "No se pudieron comparar los registros",
  "result.agreed":
    "Ambos recuentos pasaron la verificación. Las entradas firmadas coinciden hasta el recuento final. Los testigos pueden firmar el mismo registro en momentos distintos.",
  "result.caution":
    "Aunque las copias coincidan, podrían estar desactualizadas o proceder del mismo operador. Comprueba de dónde proviene cada una.",
  "result.incomplete":
    "No se pudo completar la verificación. Revisa los datos de la elección y los archivos y vuelve a intentarlo.",
  "result.timeout":
    "Se agotó el tiempo de comparación. Vuelve a intentarlo en un dispositivo más rápido.",
  "result.read": "No se pudo leer uno de los archivos. Vuelve a elegir ambos archivos.",
  "result.unavailable":
    "No se pudo iniciar o completar la verificación en este dispositivo. Prueba con un navegador compatible con WebAssembly y Web Workers.",
  "result.invalid-response":
    "No se pudo interpretar el resultado del verificador. Inicia otra verificación.",
  "result.reason": "Código del verificador",
  "result.conflict":
    "Cada registro pasó la verificación por separado. Conserva ambas copias e informa de la diferencia a quien administra la elección.",
  "conflict.definition":
    "Los registros difieren en la definición de la elección que se fijó antes de votar.",
  "conflict.voting": "Los registros ya difieren al cierre de la votación.",
  "conflict.canvass":
    "Los registros coinciden hasta el cierre de la votación, pero difieren al terminar la revisión de los votos.",
  "conflict.tally":
    "Las entradas firmadas del recuento difieren después de la revisión de los votos.",
  "report.origin": "Origen del registro (hexadecimal)",
  "report.throughCanvass": "Tras la revisión de los votos",
  "report.final": "Recuento final",
  "report.entries": { one: "{count} entrada", other: "{count} entradas" },
  "report.intake": "Firma del servicio de recepción",
  "report.witness": "Firma del testigo {number}",
  "report.root": "Raíz del registro",
  "report.details": "Identificadores de los firmantes",
  "report.time": "{time, timestamp}",
  "report.seconds": "{seconds} segundos POSIX",
  "report.note":
    "Las horas de las firmas proceden de los relojes de los firmantes. Los nombres de los archivos, las etiquetas de las fuentes y las horas de selección en este dispositivo quedan fuera del registro firmado.",
};
