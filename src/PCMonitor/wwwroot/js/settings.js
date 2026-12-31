import { ApiError, loadConnection, loadSettings, saveConnection, saveNetworks } from "./api.js";
import { create, setText } from "./dom.js";

const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
const isSecure = location.protocol === "https:";

const errorTexts = {
  Invalid: "Escribe una red como 192.168.1.0/24.",
  NotPrivate: "Solo se admiten redes privadas, no direcciones de internet.",
  TooMany: "Hay demasiadas redes. Quita alguna antes.",
  CurrentNetwork: "Estás conectado desde esa red. Quítala desde otra red o desde el PC.",
  InvalidPort: "Usa puertos entre 1024 y 65535. Algunos, como el 6000, los bloquean los navegadores.",
  SamePort: "HTTP y HTTPS necesitan puertos distintos.",
  PortInUse: "Otro programa del PC ya usa ese puerto. Elige otro.",
  CurrentProtocol: "Estás conectado por HTTPS. Desactívalo entrando por HTTP."
};

const step = (...content) => create("li", {}, ...content);
const createSteps = (...steps) => create("ol", { className: "stepList" }, ...steps);
const iphoneSteps = () => [
  step(create("a", { href: "/certificate" }, "Descarga el certificado"), " desde Safari y pulsa Permitir."),
  step("Abre Ajustes, toca Perfil descargado e instálalo."),
  step("En Ajustes > General > Información > Ajustes de confianza de los certificados, activa PCMonitor.")
];

// The certificate is offered before signing in, so the token never has to travel unprotected.
export function createSecureGuide() {
  const secureLink = create("a", {}, "Abrir la versión segura");
  const node = create("details", { className: "secureGuide", hidden: "" },
    create("summary", {}, "Conexión HTTP sin cifrar"),
    create("p", { className: "note" }, "Otra persona en tu misma red podría ver el token. Para cifrarlo todo, haz esto una sola vez en el iPhone, desde Safari:"),
    createSteps(...iphoneSteps(), step(secureLink, " y añádela a la pantalla de inicio.")));
  if (!isSecure && !isLocal) {
    loadConnection().then(({ httpsPort }) => {
      if (httpsPort === null) return;
      secureLink.href = `https://${location.hostname}:${httpsPort}/`;
      node.hidden = false;
    }).catch(() => {});
  }
  return node;
}

function createCertificateBlock() {
  const secureLink = create("a", {});
  const secureNote = create("p", { className: "note", hidden: "" }, "Con el certificado instalado, entra por ", secureLink, ".");
  return {
    node: create("div", {},
      create("h3", {}, "Certificado"),
      create("p", { className: "note" }, "Instálalo una vez en cada dispositivo para que el navegador confíe en la conexión HTTPS."),
      create("a", { className: "downloadButton", href: "/certificate" }, "Descargar certificado"),
      secureNote,
      create("details", {}, create("summary", {}, "Instalar en iPhone o iPad"), createSteps(...iphoneSteps())),
      create("details", {}, create("summary", {}, "Instalar en Windows"), createSteps(
        step("Abre el archivo PCMonitor.cer y pulsa Instalar certificado."),
        step("Elige Usuario actual y después Colocar todos los certificados en el siguiente almacén."),
        step("Pulsa Examinar, elige Entidades de certificación raíz de confianza y termina el asistente."),
        step("Cierra el navegador y vuelve a abrirlo.")))),
    update({ httpsEnabled, httpsPort }) {
      const address = `https://${location.hostname}:${httpsPort}/`;
      secureLink.href = address;
      setText(secureLink, address);
      secureNote.hidden = isSecure || !httpsEnabled;
    }
  };
}

export function createSettings({ onSignedOut }) {
  const allowed = create("ul", { className: "networkList" });
  const available = create("ul", { className: "networkList" });
  const availableBlock = create("div", { hidden: "" }, create("h3", {}, "Redes detectadas en el PC"), available);
  const input = create("input", {
    id: "networkInput", type: "text", inputmode: "text", placeholder: "192.168.1.0/24", autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false"
  });
  const addButton = create("button", { type: "submit" }, "Añadir");
  const message = create("p", { className: "formMessage", role: "alert" });
  const addresses = create("dl", { className: "factList" });
  const portInput = (id) => create("input", { id, type: "text", inputmode: "numeric", maxlength: 5, autocomplete: "off", required: "" });
  const httpInput = portInput("httpPortInput");
  const httpsInput = portInput("httpsPortInput");
  const httpsSwitch = create("input", { id: "httpsSwitch", type: "checkbox", role: "switch" });
  const saveButton = create("button", { type: "submit" }, "Guardar conexión");
  const connectionMessage = create("p", { className: "formMessage", role: "alert" });
  const connectionForm = create("form", { className: "connectionForm" },
    create("label", { for: "httpsSwitch" }, "Activar HTTPS", httpsSwitch),
    create("label", { for: "httpPortInput" }, "Puerto HTTP", httpInput),
    create("label", { for: "httpsPortInput" }, "Puerto HTTPS", httpsInput),
    create("p", { className: "note" }, "Si cambias el puerto que usas ahora, la página se abrirá en el nuevo. Tendrás que añadir otra vez el icono a la pantalla de inicio."),
    saveButton, connectionMessage);
  const certificate = createCertificateBlock();
  let networks = [];
  let isRequested = false;

  function createItem(title, detail, actionName, onAction) {
    return create("li", {},
      create("span", {}, create("b", {}, title), detail ? create("small", {}, detail) : null),
      create("button", { type: "button", "aria-label": `${actionName} ${title}`, onClick: onAction }, actionName));
  }

  function render(settings) {
    ({ networks } = settings);
    allowed.replaceChildren(...networks.map((network) =>
      createItem(network, null, "Quitar", () => save(networks.filter((candidate) => candidate !== network)))));
    if (networks.length === 0) allowed.append(create("li", {}, "Ninguna. Solo se puede entrar desde el propio PC."));
    availableBlock.hidden = settings.available.length === 0;
    available.replaceChildren(...settings.available.map(({ name, network }) =>
      createItem(network, name, "Permitir", () => save([...networks, network]))));
    addresses.replaceChildren(...settings.addresses.flatMap((address) => [
      create("div", {}, create("dt", {}, "HTTP"), create("dd", {}, `http://${address}:${settings.port}`)),
      settings.httpsEnabled ? create("div", {}, create("dt", {}, "HTTPS"), create("dd", {}, `https://${address}:${settings.httpsPort}`)) : null
    ].filter(Boolean)));
    httpInput.value = settings.port;
    httpsInput.value = settings.httpsPort;
    httpsSwitch.checked = settings.httpsEnabled;
    httpsInput.disabled = !settings.httpsEnabled;
    certificate.update(settings);
  }

  async function run(request, output = message) {
    setText(message, "");
    setText(connectionMessage, "");
    connectionMessage.classList.remove("isDone");
    addButton.disabled = true;
    saveButton.disabled = true;
    try {
      render(await request());
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onSignedOut();
      else setText(output, errorTexts[error.code] ?? "No se pudieron guardar o leer los ajustes.");
      return false;
    } finally {
      addButton.disabled = false;
      saveButton.disabled = false;
    }
  }

  const save = (nextNetworks) => run(() => saveNetworks(nextNetworks));
  const form = create("form", { className: "networkForm" },
    create("label", { for: "networkInput" }, "Añadir otra red"),
    create("div", {}, input, addButton),
    message);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (await save([...networks, input.value])) input.value = "";
  });

  httpsSwitch.addEventListener("change", () => { httpsInput.disabled = !httpsSwitch.checked; });
  connectionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const connection = { port: Number(httpInput.value) || 0, httpsPort: Number(httpsInput.value) || 0, httpsEnabled: httpsSwitch.checked };
    if (!await run(() => saveConnection(connection), connectionMessage)) return;
    const activePort = isSecure ? connection.httpsPort : connection.port;
    connectionMessage.classList.add("isDone");
    if (String(activePort) === location.port) {
      setText(connectionMessage, "Guardado.");
      return;
    }
    setText(connectionMessage, `Guardado. Abriendo el puerto ${activePort}...`);
    saveButton.disabled = true;
    // The server switches ports one second after answering.
    setTimeout(() => location.assign(`${location.protocol}//${location.hostname}:${activePort}/`), 3000);
  });

  return {
    node: create("div", {},
      create("section", { className: "detailBlock" },
        create("h2", { className: "sectionTitle" }, "Puertos y HTTPS"),
        create("p", { className: "sectionModel" }, isSecure ? "Estás conectado por HTTPS. La conexión está cifrada." : "Estás conectado por HTTP. La conexión no está cifrada."),
        connectionForm, certificate.node),
      create("section", { className: "detailBlock" },
        create("h2", { className: "sectionTitle" }, "Acceso desde la red"),
        create("p", { className: "sectionModel" }, "Solo se puede entrar desde estas redes, y siempre con el token. Incluye la de tu VPN si la usas."),
        allowed, form, availableBlock,
        create("h3", {}, "Direcciones del PC"), addresses)),
    update() {
      if (isRequested) return;
      isRequested = true;
      run(loadSettings);
    }
  };
}
