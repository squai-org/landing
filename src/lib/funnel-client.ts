import { track } from './analytics-client';

const once = <Args extends unknown[]>(send: (...args: Args) => void) => {
  let sent = false;
  return (...args: Args) => {
    if (sent) return;
    sent = true;
    send(...args);
  };
};

export const funnel = {
  ctaClick: (origin: string) => track('cta_click', { origin }),
  checkoutView: once(() => track('checkout_view')),
  formStart: once((field: string) => track('form_start', { field })),
  submit: (currency: string) => track('submit', { currency }),
  boldOpen: () => track('bold_open'),
  boldClose: () => track('bold_close'),
  videoPlay: () => track('video_play'),
  videoComplete: () => track('video_complete'),
};
