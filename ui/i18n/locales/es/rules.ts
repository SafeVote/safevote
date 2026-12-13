export const es = {
  heading: "Reglas de esta elección",
  evidence:
    "Quien tenga el registro puede comprobar las firmas, las pruebas de las papeletas y el recuento. Cualquier persona puede guardar una copia de las papeletas cifradas y sus pruebas. El registro público muestra qué identificadores de votante se usaron para enviar papeletas y cuántas veces. La oficina guarda la correspondencia entre los identificadores y los nombres. Una firma oficial identifica a quien avaló el derecho a votar o una decisión. El acceso futuro al registro depende de que la oficina cumpla su compromiso.",
  unavailableSecondDevice:
    "La elección requiere un segundo dispositivo para comprobar que tu papeleta está en el registro. Esta aplicación no puede realizar esa comprobación. Esta aplicación no puede sellar una papeleta para esta elección. {a}",
  unavailableCheckWindow:
    "Dispondrías de {a} segundos tras la recepción para consultar el localizador, con un límite de descargas de {b}. Esta aplicación no ofrece ese servicio. Esta aplicación no puede sellar una papeleta para esta elección. {c}",
  unavailableOpenTally:
    "La elección requiere que se mezclen las papeletas y se publiquen las marcas de cada una. Una combinación poco frecuente podría ser reconocible. Esta aplicación no puede verificar ese recuento. Esta aplicación no puede sellar una papeleta para esta elección. {e}",
  unknown: "Esta aplicación desconoce esta regla. Se ha detenido la votación. {a}",
  suite:
    "Las papeletas usan cifrado de grupo de 4096 bits y SHA-256. Si en el futuro alguien logra romper ese cifrado, podría leer las opciones marcadas en las papeletas que hoy se conservan.",
  mode: "Esta es una elección de práctica.",
  voting: "La votación comienza a las {a} y termina al llegar a las {b}.",
  manual:
    "En este ensayo la apertura y el cierre son manuales (intervalo firmado de 10 a 20 segundos Unix).",
  guardians:
    "Para descifrar los totales se necesitan {a} de los {b} custodios. Si colaboran, ese mismo número de custodios también podría descifrar papeletas individuales.",
  witnesses:
    "El servicio de recepción firma cada punto de control. También deben firmar {a} de los {b} testigos.",
  canvass:
    "Un miembro de la junta de escrutinio firma cada decisión sobre una papeleta. Para cerrar el escrutinio y firmar cada recuento deben firmar {a} de los {b} miembros.",
  "credential-types": "Claves de firma permitidas, por orden de preferencia: {a}.",
  "webauthn-es256": "llave de acceso del dispositivo",
  "voter-hybrid": "clave híbrida guardada en el dispositivo",
  "voter-hybrid-prf": "clave híbrida derivada de una llave de acceso",
  "replacement-reissue":
    "Para volver a votar, el emisor y el revisor deben aprobar una clave de reemplazo.",
  "replacement-last-counts":
    "Puede volver a votar antes del cierre. Cuenta su última papeleta válida.",
  "replacement-none": "Solo se puede admitir una papeleta por identificador de votante.",
  precedence: "Ningún canal de votación tiene prioridad declarada sobre otro.",
  "acceptance-auto":
    "Una papeleta admitida puede contarse salvo que la junta de escrutinio la rechace.",
  "acceptance-reviewed": "Para contar una papeleta se requiere una aceptación firmada explícita.",
  "cure-deadline": "No se declara un plazo para corregir una papeleta impugnada.",
  "cure-deadline-at": "La fecha límite para corregir una papeleta impugnada es {a}.",
  "cast-as-intended":
    "En el sitio de votación puede comprobar un borrador sellado antes de firmar. La comprobación descarta ese borrador. Para votar, selle otra papeleta.",
  check:
    "La comprobación con un segundo dispositivo tiene un plazo de cero segundos y permite cero descargas.",
  "mismatch-threshold":
    "La oficina se compromete a revisar el caso cuando se hayan comunicado {a} comprobaciones fallidas.",
  "write-in-modes": "No se admiten votos por nombres escritos a mano.",
  registeredWriteIns:
    "En las contiendas que admiten candidaturas inscritas por nominación directa, puede seleccionar sus nombres en la papeleta.",
  "minimum-group-size":
    "Cada grupo publicado debe abarcar al menos {a} papeletas, salvo si la contienda solo tiene un grupo. Los grupos pequeños pueden revelar cómo votaron las personas.",
  retention:
    "La oficina se compromete a dar acceso público hasta {a} y a conservar el archivo hasta {b}.",
  limits:
    "Límites de verificación: {a} contiendas, {b} opciones por contienda, {c} columnas por modelo de papeleta, {d} entradas del padrón y {e} bytes de texto escrito.",
  preset: "La elección no designa una política preestablecida.",
  plurality: "mayoría relativa",
  approval: "voto de aprobación",
  "n-of-m": "selección de opciones de una lista",
  contest:
    "La contienda {a} usa {b}. Máximo de marcas: {c}. Escaños: {d}. Sin clasificación por preferencias. Cada opción admite cero o una marca. Las marcas cifradas se suman sin grupo de mezcla, barajado ni votos por nombres escritos. El recuento usa mayoría relativa sin parámetros ni controles adicionales.",
  contestRegistered:
    "La contienda {a} usa {b}. De los nombres en la papeleta, puede marcar hasta {c}, incluidos los de las candidaturas inscritas por nominación directa. El número de puestos es {d}. Cada selección suma un voto a esa candidatura.",
  amendIntro:
    "El registro firmado parte de la definición fijada {locked}. Los cambios siguientes corresponden a esta copia. No acreditan que un servicio haya adoptado un horario nuevo ni que la ley local permita un cambio.",
  amendTitle: "Cambios desde que se fijó la definición",
  amendAt:
    "Definición firmada {version}, posición {position} del registro (antes del cierre de la votación).",
  amendSameId:
    "En la contienda {contest}, la opción {slot} conserva el identificador {id}. Cambiaron sus datos firmados.",
  amendChangedId:
    "En la contienda {contest}, la opción {slot} cambió de identificador de {before} a {after}.",
  amendDelta: "{field} {path}: antes {before}, ahora {after}.",
  amendCount:
    "{contest}: este cambio conserva las marcas anteriores de esta contienda si la papeleta se cuenta y su modelo sigue incluyendo la contienda.",
  amendVoid:
    "{contest}: las marcas anteriores de esta contienda quedan anuladas. Una corrección posterior no las restablece.",
  amendNoEffect: "Esta modificación no designa ninguna contienda para conservar o anular marcas.",
  amendRule: "Regla {position} de la lista ordenada: al fijarse {before}, ahora {after}.",
  amendMarked: "Modificada desde que se fijó. {rule}",
  amendAbsent: "ausente",
  amendField: "Campo de la definición",
  amendVersion: "Enlace de versión",
  amendContestTitle: "Título de la contienda",
  amendOptionId: "Identificador de la opción",
  amendOptionKind: "Tipo de opción",
  amendCandidates: "Identificadores de candidaturas de esta opción",
  amendEndorsements: "Identificadores de partidos que respaldan la opción",
  amendOptionLabel: "Texto de la opción",
  amendOptions: "Opciones de la contienda",
  amendContest: "Campo de la contienda",
  amendStyle: "Modelo de papeleta",
  amendPolicy: "Política de la elección",
  amendDeadline: "Cierre anterior de la votación: {before}. Nuevo cierre: {after}.",
  unixSeconds: "{seconds} segundos Unix",
  amendCloses: "Cierre de la votación (segundos Unix)",
} as const;
