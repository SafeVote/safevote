import type { en } from "../en/organizer.ts";

// The practice ballot uses the labels Yes and No in both display orders.
export const es: {
  readonly [K in keyof typeof en]: (typeof en)[K] extends string
    ? string
    : Readonly<Record<"one" | "other", string>>;
} = {
  "page.title": "SafeVote · {title}",
  "page.skip": "Saltar al contenido principal",
  "page.practice": "Solo para prácticas",
  "page.footer": "Usa datos y elecciones ficticios. Mantén en privado los códigos de cuenta.",
  "page.account": "Cuenta",

  "area.workspace": "Panel de elecciones",
  "area.registration": "Registro de organizadores",

  "error.fresh-sign-in-required":
    "Vuelve a iniciar sesión para continuar. Este paso requiere haber iniciado sesión en los últimos 15 minutos.",
  "error.sign-in-required": "Se ha cerrado la sesión. Vuelve a iniciarla para continuar.",
  "error.already-signed-in":
    "Ya hay una sesión abierta en este navegador. No se creó otra cuenta. Recarga la página para ver la cuenta activa.",
  "error.passkey-step-expired":
    "Se acabó el tiempo para usar la clave de acceso. Vuelve a intentarlo. Si el problema persiste, comprueba que el navegador permite las cookies de este sitio.",
  "error.unknown-passkey":
    "Ninguna cuenta de este sitio usa esa clave de acceso. Elige otra clave o crea una cuenta.",
  "error.passkey-refused":
    "No pudimos verificar la respuesta de tu clave de acceso. No se realizó ningún cambio. Inténtalo de nuevo o usa otra clave.",
  "error.slow-down":
    "Han llegado demasiadas solicitudes a la vez. Espera un minuto y vuelve a intentarlo.",
  "error.starting": "SafeVote se está iniciando. Espera un momento y vuelve a intentarlo.",
  "error.invalid-request":
    "No pudimos leer la solicitud de la página. Recárgala e inténtalo de nuevo.",
  "error.request-too-large":
    "La solicitud es demasiado grande. Revisa los datos e inténtalo de nuevo.",
  "error.wrong-host":
    "Este servicio de SafeVote no reconoce la dirección de la página. Ábrela desde la dirección que te facilitaron.",
  "error.wrong-origin":
    "No pudimos confirmar que la solicitud procediera de esta página y la rechazamos. Recarga la página e inténtalo de nuevo.",
  "error.request-failed":
    "SafeVote tuvo un problema al procesar la solicitud. Espera un momento e inténtalo de nuevo. Si persiste, avisa a quien gestiona el servicio.",
  "error.not-found": "No encontramos esa elección en esta cuenta.",
  "error.no-passkeys": "Abre la página en un navegador actualizado que admita claves de acceso.",
  "error.cancelled":
    "Se cerró la ventana de la clave de acceso antes de iniciar sesión. Vuelve a intentarlo. Si aún no tienes una clave para este sitio, crea una cuenta.",
  "error.cancelled-create":
    "Se cerró la ventana de la clave de acceso antes de crear la cuenta. Puedes volver a intentarlo.",
  "error.connection":
    "No pudimos conectar con SafeVote. Comprueba tu conexión e inténtalo de nuevo.",
  "error.failed":
    "SafeVote no pudo completar este paso. Comprueba qué cambió antes de volver a intentarlo.",
  "error.invalid-response":
    "SafeVote envió una respuesta inesperada. Recarga la página para comprobar qué se guardó.",
  "error.invalid-redirect":
    "SafeVote no reconoció la dirección de acceso a Google y mantuvo abierta esta página. Intenta iniciar sesión con una clave de acceso.",
  "error.google-sign-in-failed":
    "No se completó el inicio de sesión con Google. Vuelve a intentarlo o usa una clave de acceso.",
  "error.unmounted-field":
    "Este formulario ya no está disponible. Vuelve a abrir la página y comprueba qué se guardó.",
  "error.fallback": "No pudimos completar este paso. Inténtalo de nuevo.",

  "form.problems": {
    one: "Hay que corregir {count} campo. Está marcado arriba.",
    other: "Hay que corregir {count} campos. Están marcados arriba.",
  },

  "progress.opening": "Abriendo SafeVote…",
  "progress.passkey": "Esperando tu clave de acceso…",
  "progress.google": "Abriendo el acceso a Google…",
  "progress.signingOut": "Cerrando sesión…",
  "progress.elections": "Abriendo el panel…",
  "progress.code": "Obteniendo el código de tu cuenta…",
  "status.copied": "Código copiado.",
  "session.signIn": "Volver a iniciar sesión",
  "session.google": "Volver a iniciar sesión con Google",
  "session.retry": "Intentar de nuevo",
  "open.problem.title": "No se pudo abrir la página",
  "account.myCode": "Mi código",
  "account.signOut": "Cerrar sesión",

  "welcome.voter.eyebrow": "Para organizadores",
  "welcome.voter.title": "Obtén el código de tu cuenta.",
  "welcome.voter.lead": "Usa ese código para asumir una función en la elección de práctica.",
  "welcome.voter.step.signIn": "Crea una cuenta o inicia sesión",
  "welcome.voter.step.share": "Copia el código privado de tu cuenta",
  "welcome.voter.step.wait": "Pégalo en la terminal de práctica cuando se te pida",
  "welcome.voter.panel.title": "Tu cuenta de organización",
  "welcome.voter.panel.body":
    "Con tu clave de acceso puedes iniciar sesión usando el desbloqueo de pantalla o una llave de seguridad.",
  "welcome.voter.recovery":
    "Conserva tu clave de acceso. Si la pierdes, aún no hay forma de recuperar la cuenta.",
  "welcome.organizer.eyebrow": "Para organizadores",
  "welcome.organizer.title": "Organiza una votación que se pueda verificar.",
  "welcome.organizer.lead":
    "Una persona prepara la papeleta y puede sustituir claves de votación. Otra cierra la votación y comprueba el recuento.",
  "welcome.organizer.step.ballot": "Inicia sesión con la cuenta asignada",
  "welcome.organizer.step.invite": "Revisa los datos en el panel",
  "welcome.organizer.step.lock": "Confirma la acción cuando los datos coincidan",
  "welcome.organizer.panel.title": "Tu panel de elecciones",
  "welcome.organizer.panel.body":
    "Usa el desbloqueo de pantalla del dispositivo o una llave de seguridad. Esta cuenta es independiente de la que usas para votar.",
  "welcome.createAccount": "Crear cuenta con una clave de acceso",
  "welcome.signIn": "Iniciar sesión con una clave de acceso",
  "welcome.google": "Continuar con Google",
  "welcome.recovery":
    "Conserva tu clave de acceso. Si la pierdes, aún no hay forma de recuperar esta cuenta.",

  "nav.allElections": "Todas las elecciones",
  "code.title": "Código de tu cuenta",
  "code.lead": "La terminal de práctica usa este código para asignar una función a tu cuenta.",
  "code.copy": "Copiar código de cuenta",
  "code.copied": "Copiado",
  "code.blocked":
    "El navegador ha bloqueado la copia. Selecciona el código y cópialo con el teclado o el menú.",
  "code.note": "El código solo identifica tu cuenta en este sitio. No sirve para votar.",
  "code.next.title": "Próximos pasos",
  "code.share.organizer":
    "Pega el código en la terminal de práctica cuando te lo pida para esta cuenta.",
  "code.next.wait":
    "Mantén abierta esta sesión. Usa otro perfil del navegador para la segunda cuenta.",
  "code.next.open":
    "Cuando aparezca la dirección del panel en la terminal, ábrela en este mismo perfil.",

  "proposal.eyebrow": "Elección de práctica",
  "proposal.heading": "Prepara una elección",
  "proposal.lead":
    "Prepara la papeleta para tres votantes ficticios. Podrás revisar los datos antes de aprobarlos.",
  "proposal.title": "Título de la elección",
  "proposal.question": "Pregunta de sí o no",
  "proposal.answers": "Los votantes pueden elegir «Yes» (sí), «No» o dejar la pregunta en blanco.",
  "proposal.styles": "Modelos de papeleta",
  "proposal.voter": "Votante {number}",
  "proposal.west": "Oeste · «No» primero",
  "proposal.east": "Este · «Yes» primero",
  "proposal.timing": "Calendario de la elección",
  "proposal.countMethod": "Método de recuento",
  "proposal.openTally": "Mezclar y abrir las papeletas para el recuento",
  "proposal.openHelp":
    "Las autoridades mezclan las papeletas cifradas y después abren cada una para contar los votos. Esta prueba utiliza horarios manuales y claves de votación híbridas.",
  "proposal.invalidTally":
    "Elige un método de recuento disponible. El recuento abierto utiliza horarios manuales y claves de votación híbridas.",
  "proposal.votingKeys": "Claves de votación",
  "proposal.allowMixed": "Permitir una clave de acceso para votar en esta elección de prueba",
  "proposal.mixedHelp":
    "Los votantes empiezan con claves de votación híbridas. Esta regla también permite usar una clave de acceso para {site} tras la aprobación del cambio de dispositivo por la persona responsable del censo. Solo se puede votar con esa clave de acceso en el cliente de prueba independiente. El inicio de sesión de los organizadores sigue igual.",
  "proposal.invalidBallotProfile":
    "Actualiza el formulario para comprobar qué claves de votación admite esta elección.",
  "proposal.scheduled": "Fijar los plazos de votación y conservación (UTC)",
  "proposal.manual": "Control manual. No se fijarán fechas de apertura, cierre ni conservación.",
  "proposal.timeGuide":
    "Introduce las cuatro fechas y horas en UTC. La votación debe empezar antes de terminar. Conserva los registros públicos al menos hasta el cierre y el archivo al menos hasta la fecha de conservación de los registros públicos.",
  "proposal.opens": "Apertura de la votación (UTC)",
  "proposal.closes": "Cierre de la votación (UTC)",
  "proposal.publicUntil": "Conservar los registros públicos hasta (UTC)",
  "proposal.archiveUntil": "Conservar el archivo hasta (UTC)",
  "proposal.timeFormat": "Usa el formato AAAA-MM-DDTHH:MM:SSZ, por ejemplo 2030-01-01T09:00:00Z.",
  "proposal.invalidTime":
    "Introduce una fecha y hora válidas en UTC, con los segundos y la Z final.",
  "proposal.invalidTitle":
    "Introduce un título de hasta 256 bytes en UTF-8 sin caracteres de control.",
  "proposal.invalidQuestion":
    "Introduce una pregunta de hasta 256 bytes en UTF-8 sin caracteres de control.",
  "proposal.invalidStyle": "Elige Este u Oeste para este votante.",
  "proposal.preparing": "Preparando la elección para su revisión…",
  "proposal.submit": "Revisar la elección y la lista de votantes",

  "review.proposalFailed":
    "No pudimos confirmar la propuesta. Vuelve a cargar la revisión para comprobar qué se guardó.",
  "review.unassigned": "Esta cuenta aún no tiene ninguna elección asignada.",
  "review.heading": "Revisión de la elección",
  "review.manual": "Control manual",
  "review.noSchedule": "Esta elección no tiene fechas de apertura, cierre ni conservación.",
  "review.mixedVoting": "Esta elección de prueba admite claves de acceso para votar",
  "review.schedule": "Plazos de votación y conservación (UTC)",
  "review.opens": "Apertura de la votación",
  "review.closes": "Cierre de la votación",
  "review.publicUntil": "Conservar los registros públicos hasta",
  "review.archiveUntil": "Conservar el archivo hasta",
  "review.openTally": "Recuento abierto",
  "review.openHelp":
    "Las reglas de esta elección exigen que las autoridades mezclen las papeletas cifradas antes de abrir cada una para contar los votos.",
  "review.approveOpen": "Aprobar el recuento abierto y la lista de votantes",
  "review.openApproved": "Recuento abierto y lista de votantes aprobados",
  "review.approveSchedule": "Aprobar la elección, los plazos y la lista de votantes",
  "review.scheduleApproved": "Elección, plazos y lista de votantes aprobados",
  "review.voters": "Lista de votantes",
  "review.handles":
    "Compara cada identificador público y su modelo de papeleta con la lista aprobada.",
  "review.style": "Modelo de papeleta · {style}",
  "review.codes": "Códigos de verificación",
  "review.compare": "Compara los tres códigos con los de la terminal de práctica antes de aprobar.",
  "review.definition": "Definición de la elección",
  "review.roll": "Lista de votantes",
  "review.code": "Código de la elección",
  "review.approve": "Aprobar la elección y la lista de votantes",
  "review.approving": "Guardando la aprobación…",
  "review.approved": "Elección y lista de votantes aprobadas",
  "review.unavailable":
    "No se pudo cargar la revisión de la elección. Inténtalo de nuevo para ver tu asignación.",
  "error.stale-review":
    "La elección o la lista de votantes ha cambiado. Revisa la última versión antes de aprobar.",
  "error.review-forbidden":
    "Esta cuenta no puede aprobar esa revisión. Comprueba con qué cuenta has iniciado sesión.",
  "review.signin": "Vuelve a iniciar sesión para revisar la elección y la lista de votantes.",
  "review.unconfirmed":
    "No pudimos confirmar la aprobación. Vuelve a cargar la revisión para comprobar qué se guardó.",
  "review.reload": "Volver a cargar la revisión",
  "list.title": "Tus elecciones",

  "operation.replace": "Sustitución de la clave de votación",
  "operation.finish": "Cierre de la elección y recuento",
  "operation.review.replace": "Sustituir la clave de un votante",
  "operation.review.finish": "Cerrar la votación y contar las papeletas",
  "operation.confirm.replace": "Confirmar la sustitución de la clave",
  "operation.confirm.finish": "Confirmar el cierre y el recuento",
  "operation.effect.keep-earlier":
    "La clave anterior dejará de funcionar. Si el votante ya emitió una papeleta válida con ella, esa papeleta seguirá siendo válida tras el cambio de clave.",
  "operation.effect.void-earlier":
    "La clave anterior dejará de funcionar. Las papeletas anteriores de este votante dejarán de contar. Tendrá que volver a votar con la clave nueva.",
  "operation.effect.finish":
    "El cierre impide de forma permanente aceptar más papeletas y sustituir claves. SafeVote contará las papeletas válidas del registro que se muestra aquí.",
  "operation.check": "Compara estos datos con tu copia independiente antes de continuar.",
  "operation.definition": "Definición de la elección",
  "operation.code": "Código de la elección",
  "operation.target": "Identificador público del votante",
  "operation.replacement": "Huella de la nueva clave de votación",
  "operation.size": "Entradas del registro revisado",
  "operation.root": "Raíz del registro revisado",
  "operation.proceed.replace": "Revisar la sustitución de la clave",
  "operation.proceed.finish": "Revisar el cierre y el recuento",
  "operation.submit.replace": "Sustituir la clave de votación",
  "operation.submit.finish": "Cerrar la votación y hacer el recuento",
  "operation.cancel": "Cancelar",
  "operation.working": "Esperando la confirmación…",
  "operation.progress": "Mantén abierta esta página mientras SafeVote comprueba el resultado.",
  "operation.still-open": "Aún es pronto para cerrar la votación",
  "operation.closeLater":
    "SafeVote rechazó el cierre y el recuento. Cuando llegue la hora de cierre, actualiza la asignación y revisa el registro más reciente antes de volver a intentarlo.",
  "operation.outside-window": "No se ha sustituido la clave de votación",
  "operation.votingHours":
    "Solo se pueden sustituir claves durante la votación. Si todavía no ha empezado, actualiza la asignación cuando se abra y revisa el registro más reciente.",
  "operation.stale": "Revisión desactualizada",
  "operation.changed":
    "La elección o el registro ha cambiado. Actualiza la página y revisa los últimos datos antes de volver a decidir.",
  "operation.forbidden": "Esta acción no está disponible",
  "operation.account":
    "Comprueba que hayas iniciado sesión con la cuenta asignada y actualiza la página.",
  "operation.refresh": "Actualizar asignación",
  "operation.uncertain": "Resultado sin confirmar",
  "operation.uncertainHelp":
    "Es posible que la acción ya se haya realizado. Repite la misma solicitud para comprobar el resultado. La elección y el registro revisado seguirán siendo los mismos.",
  "operation.retry": "Repetir la misma solicitud",
  "operation.done.replace": "Clave de votación sustituida",
  "operation.done.finish": "Votación cerrada y papeletas contadas",
  "operation.next.keep-earlier":
    "El votante puede utilizar la nueva clave. No tiene que volver a votar para conservar una papeleta válida. Guarda el registro actualizado de la elección para verificarlo.",
  "operation.next.void-earlier":
    "Pide al votante que vuelva a votar con la nueva clave. Guarda el registro actualizado de la elección para verificarlo.",
  "operation.next.finish":
    "Guarda el registro final para que otras personas puedan verificar el recuento. Una papeleta en blanco cuenta para la participación sin sumar votos a «Yes» ni a «No».",
  "operation.counted": "Papeletas contadas",
  "operation.yes": "Yes",
  "operation.no": "No",
  "operation.download.replace": "Descargar el registro actualizado de la elección",
  "operation.download.finish": "Descargar el registro final de la elección",

  "openCount.pendingTitle": "Finalizar el recuento electoral",
  "openCount.pendingIntro":
    "Revisa la elección y el archivo del recuento antes de pedir las firmas de las autoridades electorales.",
  "openCount.review": "Revisar el archivo del recuento",
  "openCount.compare":
    "Compara estos códigos con los de tu copia. Si coinciden, pide a las autoridades electorales que firmen el recuento y den fe del registro final.",
  "openCount.inputDigest": "Archivo de entrada del recuento (SHA-256)",
  "openCount.confirm": "Confirmar y solicitar las firmas",
  "openCount.waiting": "Esperando el registro firmado…",
  "openCount.stale":
    "La asignación del recuento ha cambiado. Vuelve a cargar la página para ver la asignación actual.",
  "openCount.uncertain":
    "No se pudo confirmar la solicitud de firmas. Vuelve a cargar la página para ver si el registro firmado está disponible.",
  "openCount.refresh": "Actualizar el estado del recuento",
  "openCount.title": "Recuento electoral verificado",
  "openCount.order":
    "La definición firmada de la elección indica el orden de las columnas de cada contienda. Consúltala para saber a qué opción o espacio para escribir un nombre corresponde cada total.",
  "openCount.contest": "Contienda",
  "openCount.column": "Columna {number}",
  "openCount.writeIns": "Votos por nombres escritos",
  "openCount.name": "Nombre",
  "openCount.votes": "Votos",
  "openCount.noWriteIns": "No se registraron votos por nombres escritos.",
  "openCount.empty": "El registro no contiene ninguna contienda.",
  "openCount.digest": "SHA-256 del registro",
  "openCount.download": "Descargar el registro firmado de la elección",
};
