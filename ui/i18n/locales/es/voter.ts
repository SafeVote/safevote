import type { en } from "../en/voter.ts";

export const es: Readonly<Record<keyof typeof en, string>> = {
  officeEnable: "Comprobar pruebas independientes antes de firmar",
  officeEnableHelp:
    "Para este simulacro, necesitas comunicarte con la oficina electoral y con su revisor independiente por un canal aparte y autenticado.",
  officeTitle: "Confirma la aprobación vigente del observador",
  officeHelp:
    "Pide ahora a la oficina y a su revisor que confirmen la huella vigente para esta elección. Escríbela aquí y elige los archivos recibidos por separado. Si discrepan, no pueden confirmarla o han retirado la aprobación, detente.",
  officeFingerprint: "Huella de aprobación vigente (64 caracteres hexadecimales en minúscula)",
  officeHandout: "Aprobación firmada por la oficina (.json)",
  officeHistory: "Punto de control del observador independiente (.svj)",
  officeTime:
    "La persona que dirige el simulacro confirma que el reloj de este dispositivo está sincronizado.",
  officeCheck: "Comprobar estas pruebas",
  officeStop: "Detener: aprobación retirada o no disponible",
  officeRenew:
    "El historial verificado o la aprobación ha cambiado. Revisa de nuevo la papeleta antes de firmar.",
  officeStopped:
    "La firma está en pausa. Antes de empezar de nuevo, obtén la aprobación vigente y un punto de control por el canal independiente y comprueba el reloj.",
  language: "Idioma",
  languageName: "Español",
  pageTitle: "SafeVote · Votación de prueba",
  brand: "SafeVote",
  badge: "Solo pruebas",
  "invitation.site": "En este equipo, abre la votación de prueba de SafeVote en {site}",
  "invitation.open":
    "Elige {language}. Pide a quien organiza la votación tu archivo privado de asignación y, por separado, el código de 64 caracteres por un canal de confianza. Pégalo en «{code}» y elige «{assignment}».",
  "invitation.sign":
    "Mantén la página visible mientras firmas. Aprueba la firma solo si la huella SHA-256 del dispositivo de firma coincide por completo con la de la página. Guarda el archivo y el código en privado por si necesitas volver a intentarlo.",
  "phase.start": "Abre tu papeleta de prueba",
  "phase.busy": "Procesando tu voto…",
  "phase.choose": "Marca tu respuesta",
  "phase.review": "Revisa tu respuesta",
  "phase.sealed": "Tu voto está sellado",
  "phase.checked": "Se verificó tu borrador",
  "phase.draft-mismatch": "No se pudo verificar tu borrador",
  "phase.sign": "Firma y envía tu voto",
  "phase.retry": "No se ha confirmado el registro de tu voto",
  "phase.conflict": "Hay que revisar tu voto guardado",
  "phase.recorded": "Tu voto se registró",
  "phase.mismatch": "No pudimos verificar tu asignación",
  "phase.error": "No pudimos completar este paso",
  start:
    "Pega el código que te enviaron por separado a través de un canal de confianza. Después, elige tu archivo privado de asignación.",
  code: "Código de asignación (SHA-256)",
  codeHelp: "Usa exactamente 64 caracteres, solo dígitos (0–9) y letras minúsculas (a–f).",
  mismatch:
    "Falta el código o no coincide con el archivo. Pega los 64 caracteres y vuelve a elegir el archivo original. Si el problema persiste, contacta con quien organiza la elección.",
  again: "Volver a intentarlo",
  assignment: "Abrir archivo de asignación",
  private: "Mantén este archivo en privado. Nunca selecciones aquí una clave de firma.",
  warning:
    "Solo para practicar. En este simulacro se publican las claves secretas. Tu voto no es privado.",
  choose: "Elige una respuesta o selecciona «Dejar en blanco».",
  blank: "Dejar en blanco",
  review: "Revisar respuesta",
  answer: "Tu respuesta",
  edit: "Cambiar respuesta",
  prepare: "Sellar el voto para firmarlo",
  before:
    "Revisa la pregunta y tu respuesta. Después de sellar el voto, podrás comprobar el borrador o continuar para firmar.",
  "draft.tracker": "Código de seguimiento de este borrador",
  "draft.deadline":
    "Elige una opción antes de que pasen dos minutos. Si el borrador caduca, vuelve a abrir tu asignación para empezar de nuevo.",
  "draft.proceedHelp": "Mantén tu voto sellado y continúa para firmarlo.",
  "draft.proceed": "Continuar para firmar",
  "draft.checkHelp":
    "Puedes abrir este borrador en tu dispositivo para comprobar qué respuesta contiene. Al abrirlo, se descarta. Para votar después, tendrás que sellar una papeleta nueva.",
  "draft.check": "Comprobar este borrador",
  "draft.checkedAnswer": "Respuesta verificada en este borrador",
  "draft.checkedHelp":
    "Tu dispositivo volvió a cifrar la respuesta y el resultado coincidió con el borrador. El borrador se ha descartado. Revisa tu respuesta para sellar una papeleta nueva y votar.",
  "draft.reviewAgain": "Revisar para preparar otra papeleta",
  "draft.mismatchHelp":
    "Tu dispositivo no pudo reproducir el borrador sellado. El borrador se ha descartado. Guarda su código de seguimiento y contacta con quien organiza la elección antes de volver a intentarlo.",
  visible:
    "Mantén esta página visible mientras firmas. Si cambias de pestaña u ocultas la página, podrías perder el voto que estás preparando.",
  requestStep: "1. Firma en tu otro dispositivo",
  handoff:
    "Lleva el archivo de solicitud al dispositivo de firma de prueba. Firma allí la solicitud y trae aquí el archivo de firma.",
  request: "Descargar solicitud de firma",
  digest:
    "Antes de aprobar, compara esta huella SHA-256 con la que aparece en el dispositivo de firma",
  signatureStep: "2. Envía tu voto firmado",
  submits:
    "En cuanto elijas el archivo de firma, se enviará tu voto. Conserva la clave privada en el dispositivo de firma.",
  signature: "Elegir archivo de firma y enviar",
  passkeySign: "Firmar con la clave de acceso de votación",
  passkeyHelp:
    "Confirma con tu clave de acceso de votación para firmar y enviar esta papeleta. Mantén abierta esta página hasta que veas el resultado.",
  passkeyCancel: "Cancelar la firma y volver a empezar",
  waiting: "Mantén esta página abierta y visible mientras SafeVote verifica tu voto.",
  retry: "Reenviar el mismo voto",
  checkRecording: "Verificar el registro",
  outsideWindow:
    "El servicio de votación indica que estamos fuera del horario de votación. Consulta el horario con quien organiza la elección.",
  uncertain:
    "Es posible que tu voto haya llegado. Verifica el registro firmado sin volver a enviar tu voto.",
  "check.pending":
    "El registro que verificamos termina justo antes de la posición prevista para tu voto. Puedes volver a enviar el mismo voto firmado.",
  "check.occupied":
    "En la posición prevista para tu voto hay otra entrada. Conserva tu voto guardado y pide ayuda a quien organiza la elección.",
  "check.unavailable":
    "No pudimos completar la verificación. Mantén esta página abierta y vuelve a intentarlo. Si el problema persiste, contacta con quien organiza la elección.",
  stay: "Para volver más tarde, conserva los datos de este sitio en el navegador. Abre el mismo archivo de asignación con su código.",
  "compare-history": "Comparar con otro registro (opcional)",
  compareHelp:
    "Elige un historial de votación firmado por testigos (.sva) que hayas obtenido por separado. La comparación se realiza en este dispositivo sin enviar datos.",
  observerOnlyOptions: "Verificar una copia firmada por un observador",
  observerOnlyHelp:
    "Puedes revisar tu voto guardado con este archivo sin contactar con el servicio de votación. Si la verificación tiene éxito, verás el resultado y tu voto seguirá guardado.",
  observerOnlyHeading: "Lo que muestra la copia del observador",
  observerOptions: "Comparar un registro firmado por un observador",
  observerHelp:
    "Pide el código del observador por un canal de confianza, por separado del archivo. Pega primero el código y luego elige el archivo firmado.",
  "phase.notice": "Revisa la aprobación de la oficina electoral",
  "phase.observer-file": "Elige el registro firmado",
  "observer-notice": "Abrir el archivo de aprobación (.json)",
  noticeHelp:
    "¿Tienes un archivo de aprobación en lugar del código? Pide la huella digital vigente a la oficina electoral por un canal de confianza, por separado del archivo. Si no puedes confirmarla, detente aquí. Si la confirmaste, pégala y abre el archivo.",
  noticeFingerprint: "Huella digital del archivo de aprobación (SHA-256)",
  noticeUnavailable:
    "No pudimos verificar esta aprobación. Confirma la huella digital vigente con la oficina electoral, pégala y elige el archivo correspondiente.",
  noticeIdentity: "Observador aprobado",
  noticeSource: "Origen del registro",
  noticeRevision: "Versión de la aprobación",
  noticeTrust:
    "Revisa el observador y la versión. Si cambió la clave del observador, espera a que la oficina electoral confirme el nuevo código del observador antes de continuar.",
  noticeApprove: "Usar este código una sola vez",
  noticeRemember: "Verificar una vez y guardar la huella digital",
  noticeAdvance: "Verificar una vez y actualizar la huella digital",
  noticeRememberHelp:
    "Tras una verificación exitosa, este navegador puede recordar la aprobación para detectar archivos antiguos o contradictorios. Quienes usen este navegador podrían saber que la verificaste. Pide siempre la huella vigente a la oficina electoral.",
  noticeNext:
    "Esta versión sigue a la guardada aquí. Revisa los nuevos datos antes de actualizarla.",
  noticeSame:
    "Esta aprobación coincide con la guardada en este navegador. Confirma con la oficina electoral que siga vigente.",
  noticeSaved: "Este navegador guardó la huella digital de la aprobación.",
  "notice.older":
    "Esta aprobación es anterior a la guardada aquí. Detente y consulta a la oficina electoral.",
  "notice.conflict":
    "Esta aprobación contradice la guardada aquí. Conserva ambos archivos y comunícate con la oficina electoral.",
  "notice.gap":
    "Falta al menos una versión después de la guardada aquí. Pide a la oficina electoral que revise la secuencia.",
  "notice.storage":
    "La aprobación guardada cambió o no se pudo comprobar. Vuelve a abrir la aprobación con la huella vigente antes de intentarlo de nuevo.",
  noticeSettings: "Aprobaciones de la oficina electoral guardadas en este navegador",
  noticeForgetHelp:
    "Al borrar todas las aprobaciones de este sitio perderás la protección contra aprobaciones antiguas o contradictorias. Se conservará tu voto guardado. Nunca borres aprobaciones para ignorar un aviso.",
  noticeForget: "Borrar todas las aprobaciones de este sitio",
  "forget.done": "Se borraron las aprobaciones. Tu voto guardado sigue intacto.",
  "forget.failed": "No pudimos confirmar que se hayan borrado las aprobaciones.",
  noticeCancel: "Cancelar y volver",
  observerCode: "Código del observador",
  "compare-observer": "Elegir el archivo del observador (.svj)",
  observerPrivacy:
    "La verificación se realiza en este dispositivo. Mantén en privado tu voto y tu código de seguimiento.",
  observerUnavailable:
    "No pudimos verificar este registro. Confirma el código vigente del observador con la oficina electoral y comprueba que elegiste el archivo correcto.",
  observerVerified: "La firma del observador coincide con el código del observador que elegiste.",
  "observer.recent": "Registro reciente.",
  "observer.outside-window": "Fuera del intervalo de tiempo.",
  observerWindow:
    "Verificamos cuándo el observador obtuvo esta copia y cuándo la firmaron suficientes testigos. Ambas horas deben estar entre 24 horas antes y 5 minutos después de la verificación, según el reloj de este dispositivo.",
  observerLimits:
    "Esta verificación no indica si el observador es independiente ni si este es el registro más reciente. Tampoco te autoriza a votar de nuevo.",
  compareUnavailable: "No pudimos comparar ese archivo. Revísalo y vuelve a intentarlo.",
  compareKept: "La comparación anterior sigue en pantalla.",
  compareFirst: "Registro del servicio de votación",
  compareSecond: "Registro de tu archivo",
  checkpointOptions: "Identificar los registros para una revisión privada",
  checkpointHelp:
    "Guarda solo el tamaño y la raíz de cada registro. El primero procede del servicio de votación y el segundo, de tu archivo. Estas referencias permiten localizar los registros para revisarlos.",
  checkpointPrivacy:
    "Mantén el archivo en privado. Las referencias podrían revelar cuándo votaste. El archivo permanece en Descargas aunque borres los datos de esta pantalla.",
  checkpointSave: "Guardar referencias de los registros",
  forkOptions: "Conservar ambos registros",
  forkKeep:
    "Guarda el registro del servicio de votación antes de cerrar la página. Consérvalo junto con el archivo que elegiste y anota de dónde procede cada uno.",
  forkPrivacy:
    "Mantén estos archivos en privado. Contienen registros de la votación y podrían permitir identificar tu voto.",
  forkSave: "Guardar el primer registro",
  "original.pending": "Este registro termina justo antes de la posición prevista para tu voto.",
  "original.occupied": "En la posición prevista para tu voto hay otra entrada.",
  "conflict.exact":
    "Tu voto firmado aparece en la posición prevista. Esta verificación no emite un comprobante ni indica si tu voto se contó.",
  "conflict.unresolved": "Este registro no permite confirmar qué pasó con tu voto guardado.",
  "compared.same": "Ambos registros contienen las mismas entradas.",
  "compared.first-shorter":
    "El segundo registro contiene todas las entradas del primero y añade otras al final.",
  "compared.second-shorter":
    "El primer registro contiene todas las entradas del segundo y añade otras al final.",
  "compared.fork": "Los registros firmados se contradicen.",
  difference: "Primera diferencia en la posición",
  compareLimits: "Comprueba de dónde procede cada registro y cuándo se emitió.",
  zeroBased: "Las posiciones empiezan en cero.",
  "conflict.seen":
    "Tu código de seguimiento aparece en el registro, pero la entrada firmada en la posición prevista no coincide con tu voto guardado.",
  "conflict.changed":
    "En este registro figura una credencial de voto distinta para ti. Tu voto guardado se firmó con una credencial anterior.",
  "conflict.displaced":
    "En este registro, otro voto ya usó el número de tu voto. Aunque se añadan más entradas, este registro nunca podrá aceptar tu voto guardado.",
  conflictHelp:
    "Contacta con quien organiza la elección y cuéntale lo que dice esta pantalla. No envíes tus archivos privados.",
  conflictKeep:
    "Conserva los datos de este sitio en el navegador. Si los borras, podrías perder tu voto guardado.",
  conflictClose: "Cerrar y conservar mi voto guardado",
  recorded:
    "SafeVote encontró tu voto en el registro verificado de la elección. Cuando se publiquen los resultados, podrás comprobar si se contó.",
  tracker: "Código de seguimiento de tu voto",
  save: "Mantén el comprobante en privado. Cuando se publiquen los resultados, úsalo con el verificador sin conexión.",
  download: "Guardar comprobante",
  evidence: "Conservar pruebas para una reclamación",
  evidenceHelp:
    "Si falta tu voto, quien revise la reclamación podrá comparar esta copia firmada por testigos con el registro final. Al guardarla también verás en pantalla la posición de tu voto.",
  evidencePrivacy:
    "Esta copia podría vincularte con tu voto. Las claves secretas publicadas para este simulacro pueden revelar qué elegiste. El archivo permanece en Descargas aunque borres los datos de esta pantalla.",
  evidenceSave: "Guardar el registro firmado por testigos",
  evidencePosition: "Posición de tu voto en el registro",
  evidenceKeep:
    "Conserva este número junto con el archivo y el comprobante. Las posiciones empiezan en cero.",
  error:
    "No se ha confirmado el registro de tu voto. Revisa tus archivos. Si ya enviaste un voto, pide ayuda a quien organiza la elección.",
  reset: "Volver a empezar",
  done: "Finalizar y borrar los datos de esta pantalla",
};
