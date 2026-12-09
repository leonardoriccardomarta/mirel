/*
  gift-card.js — QR code, copy-to-clipboard and print for templates/gift_card.liquid (a standalone document, so
  it does not load theme.js). Needs assets/qr-code.js loaded first. Vanilla ES6+, delegated listeners.
*/
(() => {
  'use strict';

  /**
   * Shopify's `t` filter returns HTML-escaped text (it's -> it&#39;s) and `escape` in a data-* attribute escapes it
   * again, so texts read from data-* attributes still hold entities. This returns plain text; use it only with
   * textContent / setAttribute (see the same helper in theme.js).
   */
  const textOf = (element, key) => {
    const text = element.dataset[key] == null ? '' : String(element.dataset[key]);
    if (!text.includes('&')) return text;
    const holder = document.createElement('textarea');
    holder.innerHTML = text;
    return holder.value;
  };

  const announce = (root, message) => {
    const status = root.querySelector('[data-gift-card-status]');
    if (!status) return;
    status.textContent = '';
    window.setTimeout(() => {
      status.textContent = message;
    }, 50);
  };

  const copyCode = async (button) => {
    const root = button.closest('[data-gift-card]');
    const input = root.querySelector('[data-gift-card-code]');
    const label = button.textContent;

    try {
      await navigator.clipboard.writeText(input.value);
    } catch (error) {
      // Clipboard API unavailable (insecure context / older browser): fall back to selection + execCommand.
      input.select();
      document.execCommand('copy');
    }

    button.textContent = textOf(button, 'copiedText');
    announce(root, textOf(button, 'copiedText'));
    window.setTimeout(() => {
      button.textContent = label;
    }, 2000);
  };

  /** Draws the QR code (assets/qr-code.js) for the gift card's QR identifier. Fails soft: the code text stays. */
  const renderQrCode = () => {
    const figure = document.querySelector('[data-gift-card-qr]');
    const target = figure?.querySelector('[data-gift-card-qr-code]');
    if (!figure || !target || !figure.dataset.value || !window.QrCode) return;

    try {
      const svg = window.QrCode.toSvgElement(figure.dataset.value, { ecc: 'M', border: 4 });
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', textOf(figure, 'label'));
      target.replaceChildren(svg);
      figure.hidden = false;
    } catch (error) {
      figure.hidden = true;
    }
  };

  renderQrCode();

  document.addEventListener('click', (event) => {
    const copy = event.target.closest('[data-gift-card-copy]');
    if (copy) {
      copyCode(copy);
      return;
    }

    if (event.target.closest('[data-gift-card-print]')) window.print();
  });
})();
