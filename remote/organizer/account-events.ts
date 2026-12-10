// A same-origin notice can invalidate the displayed account. It never names
// an account or authorizes one. Only the service can establish a fresh session.
interface Channel {
  send(value: string): void;
  close(): void;
}
export interface AccountEventPorts {
  open(name: string, receive: (data: unknown) => void): Channel;
  onPageShow(show: (persisted: boolean) => void): () => void;
}

const browser: AccountEventPorts = {
  open(name, receive) {
    const channel = new BroadcastChannel(name);
    const message = (event: MessageEvent<unknown>) => receive(event.data);
    channel.addEventListener("message", message);
    return {
      send: channel.postMessage.bind(channel),
      close() {
        channel.removeEventListener("message", message);
        channel.close();
      },
    };
  },
  onPageShow(show) {
    const listener = (event: PageTransitionEvent) => show(event.persisted);
    window.addEventListener("pageshow", listener);
    return () => window.removeEventListener("pageshow", listener);
  },
};

const notice = "invalidate";
export function accountEvents(
  invalidate: () => void,
  ports: AccountEventPorts = browser,
): { notify: () => void; close: () => void } {
  let closed = false;
  let receiving = false;
  function discard() {
    if (closed || receiving) return;
    receiving = true;
    try {
      invalidate();
    } finally {
      receiving = false;
    }
  }

  let channel: Channel | undefined;
  try {
    channel = ports.open("safevote-organizer-account", (data) => {
      if (data === notice) discard();
    });
  } catch {
    // A restricted browser may deny the channel. Keep local checks active.
  }
  const stop = ports.onPageShow((persisted) => {
    // A page restored from the back-forward cache may have missed notices.
    if (persisted) discard();
  });
  return {
    notify() {
      if (closed || receiving) return;
      try {
        channel?.send(notice);
      } catch {
        // A failed notification cannot undo a local session change.
      }
    },
    close() {
      if (closed) return;
      closed = true;
      stop();
      channel?.close();
    },
  };
}
