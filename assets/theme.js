/*
  theme.js — vanilla ES6+, no dependencies.
  Modules: Overlay, Panels (cart drawer + mobile menu), Cart (Cart API + Section Rendering API),
  FreeShipping (cart drawer progress bar), QuantityInput, ProductForm, VariantPicker, StickyAtc, HeaderMenu,
  CollectionSort, PredictiveSearch (/search/suggest.json), BeforeAfter (image comparison slider),
  CollectionFilters (collection filtering + drawer), Recommendations (cross-sell / bundle),
  LocalizationForm (country/language), Countdown (promo timer), AutoplayVideo (background video + pause),
  CartUpsell + CartExtras (cart drawer suggestions, order note),
  Hotspots (shoppable image pins), AddressForm (account address country/province + delete confirmation).
  All interaction is wired through delegated listeners on `document`, so content that is re-rendered
  (cart drawer, product sections, theme editor reloads) keeps working without re-binding.
*/
(() => {
  'use strict';

  /**
   * Shopify's `t` filter returns HTML-escaped text (it's -> it&#39;s), and `escape` on top of it for a data-*
   * attribute escapes it a second time. Text that reaches JS through window.theme.strings (JSON) or a data-*
   * attribute is therefore still escaped, and textContent / setAttribute / confirm() would print the entities.
   * This turns them back into plain text. Use the result ONLY with textContent, setAttribute, announce() or
   * confirm(): never with innerHTML. Plain text passes through unchanged.
   */
  const decodeEntities = (value) => {
    const text = value == null ? '' : String(value);
    if (!text.includes('&')) return text;
    const holder = document.createElement('textarea');
    holder.innerHTML = text;
    return holder.value;
  };

  /** Reads a translated string from a data-* attribute (see decodeEntities). */
  const textOf = (element, key) => decodeEntities(element.dataset[key]);

  const { routes = {}, strings: rawStrings = {}, moneyFormat = '{{amount}}' } = window.theme || {};
  const strings = Object.fromEntries(Object.entries(rawStrings).map(([key, value]) => [key, decodeEntities(value)]));

  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isVisible = (element) => element.getClientRects().length > 0;

  const debounce = (callback, wait) => {
    let timeout;
    return (...args) => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => callback(...args), wait);
    };
  };

  const announce = (message) => {
    const region = document.querySelector('[data-live-region]');
    if (!region) return;
    region.textContent = '';
    // A short delay makes screen readers announce repeated identical messages.
    window.setTimeout(() => {
      region.textContent = message;
    }, 50);
  };

  /**
   * Formats an amount in minor units (cents) with the store's money format (shop.money_format),
   * so client-rendered prices match the ones Liquid renders with the `money` filter.
   */
  const formatMoney = (cents, format = moneyFormat) => {
    const amount = (value, precision, thousands, decimal) => {
      const [whole, fraction] = (Number(value) / 100).toFixed(precision).split('.');
      return whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands) + (fraction ? decimal + fraction : '');
    };

    return format.replace(/\{\{\s*(\w+)\s*\}\}/, (match, name) => {
      switch (name) {
        case 'amount':
          return amount(cents, 2, ',', '.');
        case 'amount_no_decimals':
          return amount(cents, 0, ',', '.');
        case 'amount_with_comma_separator':
          return amount(cents, 2, '.', ',');
        case 'amount_no_decimals_with_comma_separator':
          return amount(cents, 0, '.', ',');
        case 'amount_with_apostrophe_separator':
          return amount(cents, 2, "'", '.');
        case 'amount_no_decimals_with_space_separator':
          return amount(cents, 0, ' ', '.');
        case 'amount_with_space_separator':
          return amount(cents, 2, ' ', ',');
        case 'amount_with_period_and_space_separator':
          return amount(cents, 2, ' ', '.');
        default:
          return match;
      }
    });
  };

  /* ------------------------------------------------------------------ Overlay (scroll lock) */
  const Overlay = (() => {
    let count = 0;
    return {
      lock() {
        count += 1;
        document.documentElement.classList.add('has-overlay');
      },
      unlock() {
        count = Math.max(0, count - 1);
        if (count === 0) document.documentElement.classList.remove('has-overlay');
      },
    };
  })();

  /* ------------------------------------------------------------------ Panels: cart drawer + mobile menu */
  const Panels = (() => {
    const registry = new Map();

    const syncToggles = (name, expanded) => {
      document.querySelectorAll(`[data-panel-toggle="${name}"]`).forEach((toggle) => {
        toggle.setAttribute('aria-expanded', String(expanded));
      });
    };

    const create = (root, name) => {
      const panel = root.querySelector('[data-panel]');
      let opener = null;

      const isOpen = () => root.classList.contains('is-open');

      const open = (trigger) => {
        if (isOpen()) return;
        opener = trigger || document.activeElement;
        root.removeAttribute('inert');
        root.setAttribute('aria-hidden', 'false');
        root.classList.add('is-open');
        Overlay.lock();
        syncToggles(name, true);
        // Lets other modules react (the cart drawer loads its product suggestions the first time it opens).
        document.dispatchEvent(new CustomEvent('panel:open', { detail: { name } }));
        window.requestAnimationFrame(() => {
          const target = panel.querySelector('[data-autofocus]') || panel;
          target.focus({ preventScroll: true });
        });
      };

      const close = () => {
        if (!isOpen()) return;
        root.classList.remove('is-open');
        root.setAttribute('aria-hidden', 'true');
        root.setAttribute('inert', '');
        Overlay.unlock();
        syncToggles(name, false);
        if (opener && opener.isConnected && isVisible(opener)) opener.focus();
        opener = null;
      };

      const trapFocus = (event) => {
        const items = [...panel.querySelectorAll(FOCUSABLE)].filter(isVisible);
        if (!items.length) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };

      return { root, isOpen, open, close, trapFocus };
    };

    const scan = () => {
      document.querySelectorAll('[data-panel-root]').forEach((root) => {
        const name = root.dataset.panelRoot;
        const existing = registry.get(name);
        if (!existing || existing.root !== root) registry.set(name, create(root, name));
      });
      [...registry.keys()].forEach((name) => {
        if (!registry.get(name).root.isConnected) registry.delete(name);
      });
    };

    const get = (name) => registry.get(name);
    const has = (name) => registry.has(name);
    const closeAll = () => registry.forEach((panel) => panel.close());

    const init = () => {
      scan();

      document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-panel-toggle]');
        if (toggle) {
          const panel = get(toggle.dataset.panelToggle);
          // Without a panel (e.g. the cart page) the link keeps its normal navigation.
          if (!panel) return;
          event.preventDefault();
          if (panel.isOpen()) panel.close();
          else {
            closeAll();
            panel.open(toggle);
          }
          return;
        }

        const closer = event.target.closest('[data-panel-close]');
        if (closer) {
          const root = closer.closest('[data-panel-root]');
          if (root) get(root.dataset.panelRoot)?.close();
        }
      });

      document.addEventListener('keydown', (event) => {
        // Escape inside open search suggestions only closes the suggestions; a second Escape closes the panel.
        if (event.key === 'Escape' && event.target.closest?.('[data-predictive-input][aria-expanded="true"]')) return;

        registry.forEach((panel) => {
          if (!panel.isOpen()) return;
          if (event.key === 'Escape') {
            event.stopPropagation();
            panel.close();
          } else if (event.key === 'Tab') {
            panel.trapFocus(event);
          }
        });
      });

      // The mobile menu is not needed once the inline desktop navigation is shown.
      window.matchMedia('(min-width: 990px)').addEventListener('change', (event) => {
        if (event.matches) get('menu')?.close();
      });
    };

    return { init, scan, get, has };
  })();

  /* ------------------------------------------------------------------ Free shipping progress bar (cart drawer) */
  const FreeShipping = (() => {
    // Progress (0-1) and unlocked state from the previous update, so the new bar can animate from where it was.
    let previousProgress = null;
    let wasUnlocked = false;

    /**
     * Recalculates every bar inside `scope` from its data-threshold / data-total (minor units): rewrites the
     * remaining-amount message and animates the fill from the previous width to the new one.
     */
    const update = (scope = document) => {
      const bars = scope.querySelectorAll('[data-free-shipping]');

      if (!bars.length) {
        // Empty cart (or no threshold set): the next bar starts from zero.
        previousProgress = 0;
        wasUnlocked = false;
        return;
      }

      bars.forEach((bar) => {
        const threshold = Number(bar.dataset.threshold);
        const total = Number(bar.dataset.total);
        const remaining = Math.max(0, threshold - total);
        const progress = threshold > 0 ? Math.min(1, total / threshold) : 0;
        const unlocked = remaining === 0;

        const message = bar.querySelector('[data-free-shipping-message]');
        if (message) {
          message.textContent = unlocked
            ? strings.free_shipping_unlocked
            : (strings.free_shipping_remaining || '').replace('[amount]', () => formatMoney(remaining));
        }

        const track = bar.querySelector('[data-free-shipping-track]');
        if (track) track.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
        bar.classList.toggle('is-unlocked', unlocked);

        // Start from the previous width without a transition, flush styles, then move to the new width.
        bar.style.setProperty('--progress', String(previousProgress ?? progress));
        void bar.offsetWidth;
        window.requestAnimationFrame(() => bar.style.setProperty('--progress', String(progress)));

        if (unlocked && !wasUnlocked && previousProgress !== null) announce(strings.free_shipping_unlocked);
        previousProgress = progress;
        wasUnlocked = unlocked;
      });
    };

    return { update };
  })();

  /* ------------------------------------------------------------------ Cart (Cart API + Section Rendering API) */
  const Cart = (() => {
    const sectionIds = () => [
      ...new Set([...document.querySelectorAll('[data-cart-refresh]')].map((region) => region.dataset.sectionId)),
    ];

    const parseError = (data) => data.description || data.message || strings.error;

    const updateCount = (count) => {
      document.querySelectorAll('[data-cart-count]').forEach((element) => {
        element.textContent = count;
      });
      document.querySelectorAll('[data-cart-bubble]').forEach((element) => {
        element.hidden = Number(count) === 0;
      });
    };

    const setBusy = (busy) => {
      document.querySelectorAll('[data-cart-refresh]').forEach((region) => {
        region.setAttribute('aria-busy', String(busy));
      });
    };

    const render = (sections = {}) => {
      document.querySelectorAll('[data-cart-refresh]').forEach((region) => {
        const html = sections[region.dataset.sectionId];
        if (!html) return;

        const next = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-cart-refresh]');
        if (!next) return;

        const active = document.activeElement;
        const focusId = active && region.contains(active) ? active.dataset.focusId : null;
        // Keep the order note disclosure as the shopper left it.
        const openExtras = [...region.querySelectorAll('[data-cart-extra][open]')].map((details) => details.dataset.cartExtra);

        region.innerHTML = next.innerHTML;
        region.dataset.itemCount = next.dataset.itemCount;
        updateCount(next.dataset.itemCount);
        FreeShipping.update(region);
        openExtras.forEach((name) => region.querySelector(`[data-cart-extra="${name}"]`)?.setAttribute('open', ''));
        CartUpsell.refresh();

        if (focusId) {
          const target = region.querySelector(`[data-focus-id="${CSS.escape(focusId)}"]`);
          if (target) target.focus({ preventScroll: true });
        }
      });
    };

    const showError = (message) => {
      document.querySelectorAll('[data-cart-error]').forEach((element) => {
        element.textContent = message;
        element.hidden = false;
      });
    };

    const post = async (url, options) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...options.headers },
        body: options.body,
      });
      const data = await response.json();
      if (!response.ok || data.status) throw new Error(parseError(data));
      return data;
    };

    /** Adds the contents of a FormData object to the cart and re-renders every cart section. */
    const add = async (formData) => {
      formData.append('sections', sectionIds().join(','));
      formData.append('sections_url', window.location.pathname);
      const data = await post(routes.cart_add_url, { body: formData });
      render(data.sections);
      announce(strings.item_added);
      return data;
    };

    /** Adds several variants in one request ([{ id, quantity }]) and re-renders every cart section. */
    const addItems = async (items) => {
      const data = await post(routes.cart_add_url, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          sections: sectionIds().join(','),
          sections_url: window.location.pathname,
        }),
      });
      render(data.sections);
      announce(strings.item_added);
      return data;
    };

    /**
     * Updates the cart (the order note...) through /cart/update.js. Re-renders the cart sections by default;
     * pass { renderSections: false } for silent updates such as saving the order note.
     */
    const update = async (payload, { renderSections = true } = {}) => {
      const body = { ...payload };
      if (renderSections) {
        body.sections = sectionIds().join(',');
        body.sections_url = window.location.pathname;
        setBusy(true);
      }
      try {
        const data = await post(routes.cart_update_url, {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (renderSections) render(data.sections);
        return data;
      } finally {
        if (renderSections) setBusy(false);
      }
    };

    /** Sets the quantity of a line (identified by its key) and re-renders every cart section. */
    const change = async (key, quantity) => {
      setBusy(true);
      try {
        const data = await post(routes.cart_change_url, {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: key,
            quantity,
            sections: sectionIds().join(','),
            sections_url: window.location.pathname,
          }),
        });
        render(data.sections);
        announce(strings.cart_updated);
      } catch (error) {
        await refresh();
        showError(error.message || strings.quantity_error);
      } finally {
        setBusy(false);
      }
    };

    /** Re-renders the cart sections from the server without changing the cart. */
    const refresh = async () => {
      const response = await fetch(`${routes.cart_url}?sections=${sectionIds().join(',')}`);
      render(await response.json());
    };

    return { add, addItems, change, update, refresh };
  })();

  /* ------------------------------------------------------------------ Quantity inputs + cart line actions */
  const QuantityInput = (() => {
    const pending = new Map();

    const queueLineUpdate = (input) => {
      const key = input.dataset.lineKey;
      if (!key) return;
      if (!pending.has(key)) {
        pending.set(
          key,
          debounce(() => {
            pending.delete(key);
            Cart.change(key, Math.max(0, parseInt(input.value, 10) || 0));
          }, 400)
        );
      }
      pending.get(key)();
    };

    const step = (button, direction) => {
      const input = button.closest('[data-quantity]').querySelector('[data-quantity-input]');
      const min = input.min === '' ? 0 : Number(input.min);
      const max = input.max === '' ? Infinity : Number(input.max);
      const next = Math.min(max, Math.max(min, (parseInt(input.value, 10) || 0) + direction));
      if (next === Number(input.value)) return;
      input.value = next;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const minus = event.target.closest('[data-quantity-minus]');
        const plus = event.target.closest('[data-quantity-plus]');
        if (minus) step(minus, -1);
        else if (plus) step(plus, 1);

        const remove = event.target.closest('[data-cart-remove]');
        if (remove) {
          event.preventDefault();
          Cart.change(remove.dataset.lineKey, 0);
        }

        // Product card circular swatches: preview matching variant image and sync quick-add selection.
        const cardSwatch = event.target.closest('[data-card-swatch]');
        if (cardSwatch) {
          const card = cardSwatch.closest('[data-product-card]');
          if (card) {
            card.querySelectorAll('[data-card-swatch]').forEach((btn) => {
              btn.setAttribute('aria-pressed', String(btn === cardSwatch));
            });
            const variantImage = cardSwatch.dataset.variantImage;
            const primaryImage = card.querySelector('.product-card__image:not(.product-card__image--secondary)');
            if (variantImage && primaryImage && primaryImage.tagName === 'IMG') {
              primaryImage.src = variantImage;
              primaryImage.removeAttribute('srcset');
              card.classList.add('is-swatch-preview');
            }
            const variantUrl = cardSwatch.dataset.variantUrl;
            const cardLink = card.querySelector('[data-card-link]');
            if (variantUrl && cardLink) {
              cardLink.setAttribute('href', variantUrl);
            }
            const variantId = cardSwatch.dataset.variantId;
            if (variantId) {
              const select = card.querySelector('[data-quick-add-variant]');
              if (select && select.querySelector(`option[value="${variantId}"]:not([disabled])`)) {
                select.value = variantId;
              }
              const quickAddBtn = card.querySelector('[data-quick-add]');
              if (quickAddBtn) {
                quickAddBtn.dataset.variantId = variantId;
              }
            }
          }
          return;
        }

        // Product cards with several variants: "Choose options" reveals a compact variant select.
        const optionsToggle = event.target.closest('[data-quick-add-toggle]');
        if (optionsToggle) {
          const panel = document.getElementById(optionsToggle.getAttribute('aria-controls'));
          const open = optionsToggle.getAttribute('aria-expanded') !== 'true';
          optionsToggle.setAttribute('aria-expanded', String(open));
          if (panel) {
            panel.hidden = !open;
            if (open) panel.querySelector('[data-quick-add-variant]')?.focus();
          }
          return;
        }

        const quickAdd = event.target.closest('[data-quick-add]');
        if (quickAdd && !quickAdd.disabled) {
          // With a variant select (multi-variant cards) the chosen option wins over the default variant id.
          const variantSelect = quickAdd.closest('[data-quick-add-options]')?.querySelector('[data-quick-add-variant]');
          const formData = new FormData();
          formData.append('id', variantSelect ? variantSelect.value : quickAdd.dataset.variantId);
          formData.append('quantity', '1');
          quickAdd.disabled = true;
          quickAdd.classList.add('is-loading');
          Cart.add(formData)
            .then(() => {
              if (!quickAdd.hasAttribute('data-open-cart') || !Panels.has('cart')) return;
              // Shoppable image: close the pin preview, then show the updated cart.
              const pinToggle = quickAdd.closest('[data-hotspot]')?.querySelector('[data-hotspot-toggle]');
              Hotspots.closeAll();
              Panels.get('cart').open(pinToggle || quickAdd);
            })
            .catch((error) => announce(error.message))
            .finally(() => {
              quickAdd.disabled = false;
              quickAdd.classList.remove('is-loading');
            });
        }
      });

      document.addEventListener('change', (event) => {
        const input = event.target.closest('[data-quantity-input][data-line-key]');
        if (input) queueLineUpdate(input);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Product form (Ajax add to cart) */
  const ProductForm = (() => {
    const setBusy = (form, busy) => {
      form.setAttribute('aria-busy', String(busy));
      document.querySelectorAll('[data-product-atc], [data-sticky-atc-button]').forEach((button) => {
        button.setAttribute('aria-disabled', String(busy));
        button.classList.toggle('is-loading', busy);
      });
    };

    const showError = (form, message) => {
      const target = form.querySelector('[data-form-error]');
      if (!target) return;
      target.textContent = message;
      target.hidden = !message;
    };

    const init = () => {
      document.addEventListener('submit', async (event) => {
        const form = event.target.closest('form[data-product-form]');
        // On the cart page there is no drawer, so fall back to a regular form submission.
        if (!form || !Panels.has('cart')) return;

        event.preventDefault();
        if (form.getAttribute('aria-busy') === 'true') return;

        setBusy(form, true);
        showError(form, '');
        try {
          await Cart.add(new FormData(form));
          Panels.get('cart').open(event.submitter || document.activeElement);
        } catch (error) {
          showError(form, error.message);
        } finally {
          setBusy(form, false);
        }
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Gift card recipient form */
  const RecipientForm = (() => {
    /** Shows the recipient fields only while the box is checked, and disables them otherwise so nothing is sent. */
    const sync = (root) => {
      const toggle = root.querySelector('[data-recipient-toggle]');
      const fields = root.querySelector('[data-recipient-fields]');
      if (!toggle || !fields) return;
      fields.hidden = !toggle.checked;
      fields.querySelectorAll('input, textarea').forEach((field) => {
        field.disabled = !toggle.checked;
      });
    };

    /** The buy block is re-rendered on a variant change: remember what the buyer typed and put it back. */
    const read = (scope) => {
      const root = scope.querySelector('[data-recipient]');
      if (!root) return null;
      return {
        checked: root.querySelector('[data-recipient-toggle]').checked,
        values: [...root.querySelectorAll('[data-recipient-fields] input, [data-recipient-fields] textarea')].map((field) => field.value),
      };
    };

    const restore = (scope, saved) => {
      const root = scope.querySelector('[data-recipient]');
      if (!root || !saved) return;
      root.querySelector('[data-recipient-toggle]').checked = saved.checked;
      root.querySelectorAll('[data-recipient-fields] input, [data-recipient-fields] textarea').forEach((field, index) => {
        if (saved.values[index] !== undefined) field.value = saved.values[index];
      });
      sync(root);
    };

    const scan = () => document.querySelectorAll('[data-recipient]').forEach(sync);

    const init = () => {
      scan();
      document.addEventListener('change', (event) => {
        if (!event.target.matches('[data-recipient-toggle]')) return;
        const root = event.target.closest('[data-recipient]');
        sync(root);
        if (event.target.checked) root.querySelector('[data-recipient-fields] input')?.focus();
      });
    };

    return { init, scan, read, restore };
  })();

  /* ------------------------------------------------------------------ Selling plan selector */
  const SellingPlans = (() => {
    /** The radios only choose; the hidden "selling_plan" field carries the id, and is disabled for a one-time purchase. */
    const sync = (root) => {
      const checked = root.querySelector('input[type="radio"]:checked');
      const field = root.querySelector('[data-selling-plan-input]');
      if (!checked || !field) return;
      field.value = checked.value;
      field.disabled = checked.value === '';
    };

    /** The buy block is re-rendered on a variant change: remember the choice and keep it when the plan still exists. */
    const read = (scope) => {
      const root = scope.querySelector('[data-selling-plans]');
      const checked = root?.querySelector('input[type="radio"]:checked');
      return checked ? checked.value : null;
    };

    const restore = (scope, value) => {
      const root = scope.querySelector('[data-selling-plans]');
      if (!root || value === null) return;
      const match = [...root.querySelectorAll('input[type="radio"]')].find((radio) => radio.value === value);
      if (match) match.checked = true;
      sync(root);
    };

    const scan = () => document.querySelectorAll('[data-selling-plans]').forEach(sync);

    const init = () => {
      scan();
      document.addEventListener('change', (event) => {
        if (!event.target.matches('[data-selling-plans] input[type="radio"]')) return;
        sync(event.target.closest('[data-selling-plans]'));
      });
    };

    return { init, scan, read, restore };
  })();

  /* ------------------------------------------------------------------ Variant picker */
  const VariantPicker = (() => {
    const controllers = new WeakMap();

    const swapDynamicBlocks = (section, doc) => {
      const quantity = section.querySelector('[data-quantity-input]');
      const quantityValue = quantity ? quantity.value : null;
      const recipient = RecipientForm.read(section);
      const sellingPlan = SellingPlans.read(section);

      section.querySelectorAll('[data-dynamic]').forEach((current) => {
        const next = doc.querySelector(`[data-product-section] [data-dynamic="${current.dataset.dynamic}"]`);
        if (next) current.replaceWith(next);
      });

      const restored = section.querySelector('[data-quantity-input]');
      if (restored && quantityValue) restored.value = quantityValue;
      RecipientForm.restore(section, recipient);
      SellingPlans.restore(section, sellingPlan);
      StickyAtc.init();
    KineticChoreography.scan(event.target || document);
      // The "frequently bought together" total includes the current variant's price.
      Recommendations.refresh();
    };

    const setUnavailable = (section) => {
      section.querySelectorAll('[data-product-atc], [data-sticky-atc-button]').forEach((button) => {
        button.disabled = true;
        const label = button.querySelector('.button__label');
        if (label) label.textContent = strings.unavailable;
      });
    };

    /**
     * Puts the variant's own image in the first slot: the large one in the stacked desktop grid, the one on show
     * in the mobile carousel. The other slides follow in their original product order, so switching back and
     * forth never shuffles the gallery. A variant without an image leaves the gallery as it is.
     */
    const showVariantMedia = (section, variant) => {
      const mediaId = variant.featured_media?.id;
      const gallery = section.querySelector('[data-gallery-list]');
      if (!mediaId || !gallery) return;

      const target = gallery.querySelector(`[data-media-id="${mediaId}"]`);
      if (!target) return;

      if (gallery.firstElementChild !== target) {
        const position = (item) => (item === target ? -1 : Number(item.dataset.mediaPosition) || 0);
        const ordered = [...gallery.children].sort((a, b) => position(a) - position(b));
        gallery.append(...ordered);

        // The slide may have been lazy-loading far down the page: it is now the headline image.
        const image = target.querySelector('img');
        if (image) {
          image.loading = 'eager';
          image.fetchPriority = 'high';
        }
      }

      // The mobile carousel frame follows the picture that is now first, so it is never cropped.
      const ratio = target.style.getPropertyValue('--media-ratio');
      if (ratio) gallery.style.setProperty('--gallery-ratio', ratio);

      // Mobile carousel: back to the first slide. Desktop: bring the gallery back into view if it scrolled away.
      gallery.scrollLeft = 0;
      ProductGallery.syncActive(section, mediaId, 0);
      const frame = section.querySelector('[data-product-gallery]');
      if (frame && frame.getBoundingClientRect().top < 0) {
        frame.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }
    };

    const update = async (picker) => {
      const section = picker.closest('[data-product-section]');
      const variants = JSON.parse(picker.querySelector('[data-variants-json]').textContent);
      const selected = [...picker.querySelectorAll('input[type="radio"]:checked')].map((input) => input.value);
      const variant = variants.find((candidate) => candidate.options.every((value, index) => value === selected[index]));

      if (!variant) {
        setUnavailable(section);
        return;
      }

      // Immediate, before the section is re-fetched: the gallery already shows the chosen variant.
      showVariantMedia(section, variant);

      if (controllers.has(section)) controllers.get(section).abort();
      const controller = new AbortController();
      controllers.set(section, controller);

      section.setAttribute('aria-busy', 'true');
      try {
        const url = `${section.dataset.productUrl}?variant=${variant.id}&section_id=${section.dataset.sectionId}`;
        const response = await fetch(url, { signal: controller.signal });
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        swapDynamicBlocks(section, doc);
        // The featured product section lives on other pages: its variant never rewrites the address bar.
        if (section.dataset.updateUrl !== 'false') {
          window.history.replaceState({}, '', `${section.dataset.productUrl}?variant=${variant.id}`);
        }
      } catch (error) {
        if (error.name !== 'AbortError') setUnavailable(section);
      } finally {
        section.removeAttribute('aria-busy');
      }
    };

    const init = () => {
      document.addEventListener('change', (event) => {
        const picker = event.target.closest('[data-variant-picker]');
        if (picker && event.target.matches('input[type="radio"]')) {
          // Instant feedback in the legend ("Color: Rose") before the section re-renders.
          const label = event.target.closest('fieldset')?.querySelector('[data-selected-value]');
          if (label) label.textContent = event.target.value;
          update(picker);
        }
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Product gallery (mobile nav, counter, instant lightbox) */
  const ProductGallery = (() => {
    const pad = (n) => String(n).padStart(2, '0');
    let lightboxRequestId = 0;

    const getSlides = (section) => {
      const gallery = section?.querySelector('[data-gallery-list]');
      return gallery ? [...gallery.children] : [];
    };

    const syncActive = (section, mediaId, indexFallback) => {
      if (!section) return;
      const slides = getSlides(section);
      let activeIndex = typeof indexFallback === 'number' ? indexFallback : 0;
      if (mediaId && slides.length) {
        const matchedIndex = slides.findIndex((el) => el.dataset.mediaId === String(mediaId));
        if (matchedIndex >= 0) activeIndex = matchedIndex;
      }
      section.dataset.galleryActiveIndex = String(activeIndex);
      const currentEl = section.querySelector('[data-gallery-current]');
      if (currentEl) currentEl.textContent = pad(activeIndex + 1);
    };

    const stepGallery = (section, delta) => {
      const gallery = section?.querySelector('[data-gallery-list]');
      const slides = getSlides(section);
      if (!gallery || slides.length < 2) return;
      const current = Number(section.dataset.galleryActiveIndex) || 0;
      const nextIndex = (current + delta + slides.length) % slides.length;
      const target = slides[nextIndex];
      if (!target) return;
      const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
      gallery.scrollTo({ left: target.offsetLeft, behavior });
      syncActive(section, target.dataset.mediaId, nextIndex);
    };

    const getLightboxItems = (section) =>
      [...section.querySelectorAll('[data-lightbox-open]')].map((btn) => {
        const slide = btn.closest('.product__gallery-item');
        const galleryImg = slide?.querySelector('img.product__image');
        const previewSrc =
          (galleryImg?.complete && galleryImg.naturalWidth > 0 && (galleryImg.currentSrc || galleryImg.src)) ||
          galleryImg?.currentSrc ||
          galleryImg?.src ||
          '';
        return {
          src: btn.dataset.lightboxSrc,
          previewSrc,
          alt: btn.dataset.lightboxAlt || galleryImg?.alt || '',
          mediaId: btn.dataset.mediaId
        };
      });

    const renderLightbox = (dialog, items, index) => {
      if (!items.length) return;
      const safeIndex = (index + items.length) % items.length;
      dialog.dataset.lightboxIndex = String(safeIndex);
      const item = items[safeIndex];
      const host = dialog.querySelector('[data-lightbox-media]');
      if (host) {
        let img = host.querySelector('img');
        if (!img) {
          img = document.createElement('img');
          img.className = 'product-lightbox__image';
          img.decoding = 'sync';
          img.loading = 'eager';
          host.append(img);
        }
        // Paint the already-decoded gallery image synchronously on frame 1 so the modal never opens empty or delayed
        const immediateSrc = item.previewSrc || item.src;
        img.alt = item.alt;
        if (img.src !== immediateSrc) img.src = immediateSrc;

        const reqToken = String(++lightboxRequestId);
        dialog.dataset.lightboxReq = reqToken;

        // Upgrade silently in the background to the full 2400px master once decoded
        if (item.src && item.src !== immediateSrc) {
          const hiRes = new Image();
          hiRes.decoding = 'async';
          hiRes.src = item.src;
          const applyHiRes = () => {
            if (dialog.dataset.lightboxReq === reqToken && dialog.open) {
              img.src = item.src;
            }
          };
          if (typeof hiRes.decode === 'function') {
            hiRes.decode().then(applyHiRes).catch(() => {});
          } else {
            hiRes.onload = applyHiRes;
          }
        }
      }
      const counter = dialog.querySelector('[data-lightbox-counter]');
      if (counter) counter.textContent = `${pad(safeIndex + 1)} / ${pad(items.length)}`;
      const showNav = items.length > 1;
      dialog.querySelectorAll('[data-lightbox-prev], [data-lightbox-next]').forEach((btn) => {
        btn.hidden = !showNav;
      });
    };

    const openLightboxForButton = (zoomBtn) => {
      if (window.matchMedia('(max-width: 749.98px)').matches) return;
      const section = zoomBtn.closest('[data-product-section]');
      const dialog = section?.querySelector('[data-product-lightbox]');
      if (!dialog || typeof dialog.showModal !== 'function') return;
      const items = getLightboxItems(section);
      const startIndex = Math.max(0, items.findIndex((i) => i.mediaId === zoomBtn.dataset.mediaId));
      renderLightbox(dialog, items, startIndex);
      dialog.showModal();
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        // Mobile prev / next gallery navigation
        const stepPrev = event.target.closest('[data-gallery-prev]');
        const stepNext = event.target.closest('[data-gallery-next]');
        if (stepPrev || stepNext) {
          const section = (stepPrev || stepNext).closest('[data-product-section]');
          stepGallery(section, stepNext ? 1 : -1);
          return;
        }

        // Lightbox open via zoom trigger button or clicking the gallery image directly
        const zoomBtn =
          event.target.closest('[data-lightbox-open]') ||
          (event.target.matches('.product__image')
            ? event.target.closest('.product__gallery-item')?.querySelector('[data-lightbox-open]')
            : null);
        if (zoomBtn) {
          openLightboxForButton(zoomBtn);
          return;
        }

        // Lightbox navigation / close
        const prevBtn = event.target.closest('[data-lightbox-prev]');
        const nextBtn = event.target.closest('[data-lightbox-next]');
        if (prevBtn || nextBtn) {
          const dialog = (prevBtn || nextBtn).closest('[data-product-lightbox]');
          const section = dialog?.closest('[data-product-section]');
          if (!dialog || !section) return;
          const items = getLightboxItems(section);
          const current = Number(dialog.dataset.lightboxIndex) || 0;
          renderLightbox(dialog, items, current + (nextBtn ? 1 : -1));
          return;
        }

        const closeBtn = event.target.closest('[data-lightbox-close]');
        if (closeBtn) {
          closeBtn.closest('[data-product-lightbox]')?.close();
          return;
        }

        // Backdrop click closes native dialog
        if (event.target.matches('[data-product-lightbox]')) {
          event.target.close();
        }
      });

      // Keyboard Left / Right navigation inside open lightbox
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const dialog = document.querySelector('[data-product-lightbox][open]');
        if (!dialog) return;
        const section = dialog.closest('[data-product-section]');
        if (!section) return;
        event.preventDefault();
        const items = getLightboxItems(section);
        const current = Number(dialog.dataset.lightboxIndex) || 0;
        renderLightbox(dialog, items, current + (event.key === 'ArrowRight' ? 1 : -1));
      });

      // Mobile carousel scroll sync for counter & active thumbnail
      let scrollTimer = null;
      document.addEventListener(
        'scroll',
        (event) => {
          const gallery = event.target;
          if (!gallery?.matches?.('[data-gallery-list]')) return;
          window.clearTimeout(scrollTimer);
          scrollTimer = window.setTimeout(() => {
            const width = gallery.clientWidth;
            if (!width) return;
            const index = Math.round(gallery.scrollLeft / width);
            const slide = gallery.children[index];
            const section = gallery.closest('[data-product-section]');
            if (slide && section) syncActive(section, slide.dataset.mediaId, index);
          }, 80);
        },
        true
      );
    };

    return { init, syncActive };
  })();

  /* ------------------------------------------------------------------ Sticky Add to Cart (mobile) */
  const StickyAtc = (() => {
    let observer = null;

    const setVisible = (bar, visible) => {
      bar.classList.toggle('is-visible', visible);
      bar.setAttribute('aria-hidden', String(!visible));
      if (visible) bar.removeAttribute('inert');
      else bar.setAttribute('inert', '');

      const root = document.documentElement;
      root.classList.toggle('has-sticky-atc', visible);
      // Exposed so the page can reserve room for the bar.
      root.style.setProperty('--sticky-atc-height', visible ? `${bar.offsetHeight}px` : '0px');
    };

    const init = () => {
      if (observer) observer.disconnect();

      const bar = document.querySelector('[data-sticky-atc]');
      const target = document.querySelector('[data-product-atc]');
      if (!bar || !target || !('IntersectionObserver' in window)) return;

      observer = new IntersectionObserver(([entry]) => setVisible(bar, !entry.isIntersecting), {
        threshold: 0,
      });
      observer.observe(target);
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Header dropdown menus */
  const HeaderMenu = (() => {
    const closeAll = (except) => {
      document.querySelectorAll('[data-header-nav] [data-menu-details][open]').forEach((details) => {
        if (details !== except) details.removeAttribute('open');
      });
    };

    // Devices with a mouse also open menus on hover (with a short close delay); touch and keyboard use click/Enter.
    const hoverCapable = window.matchMedia('(hover: hover) and (pointer: fine)');
    let closeTimer;
    const detailsOf = (target) => target.closest?.('[data-header-nav] [data-menu-details]');

    const init = () => {
      document.addEventListener('click', (event) => {
        const summary = event.target.closest('[data-header-nav] summary');
        // Clicking a menu that hover just opened keeps it open instead of toggling it shut.
        if (summary && hoverCapable.matches && summary.parentElement.dataset.hoverOpened) {
          event.preventDefault();
          delete summary.parentElement.dataset.hoverOpened;
          return;
        }
        closeAll(summary ? summary.parentElement : null);
      });

      document.addEventListener('mouseover', (event) => {
        if (!hoverCapable.matches) return;
        const details = detailsOf(event.target);
        if (!details) {
          if (event.target.closest('[data-header-nav]')) closeAll();
          return;
        }
        window.clearTimeout(closeTimer);
        if (!details.open) {
          closeAll(details);
          details.setAttribute('open', '');
          details.dataset.hoverOpened = 'true';
        }
      });

      document.addEventListener('mouseout', (event) => {
        if (!hoverCapable.matches) return;
        const details = detailsOf(event.target);
        if (!details || details.contains(event.relatedTarget)) return;
        closeTimer = window.setTimeout(() => {
          if (!details.dataset.hoverOpened) return;
          details.removeAttribute('open');
          delete details.dataset.hoverOpened;
        }, 200);
      });

      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const open = document.querySelector('[data-header-nav] [data-menu-details][open]');
        if (!open) return;
        open.removeAttribute('open');
        open.querySelector('summary').focus();
      });

      document.addEventListener('focusin', (event) => {
        const open = document.querySelector('[data-header-nav] [data-menu-details][open]');
        if (open && !open.contains(event.target)) open.removeAttribute('open');
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Collection sorting */
  const CollectionSort = (() => {
    const init = () => {
      document.addEventListener('change', (event) => {
        const select = event.target.closest('[data-sort-select]');
        if (!select) return;
        // On collection pages CollectionFilters updates the grid in place; this is the full-navigation fallback.
        if (document.querySelector('[data-collection-results]')) return;
        const url = new URL(window.location.href);
        url.searchParams.set('sort_by', select.value);
        url.searchParams.delete('page');
        window.location.assign(url.toString());
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Predictive search (/search/suggest.json) */
  const PredictiveSearch = (() => {
    const states = new WeakMap();
    const cache = new Map();

    const parts = (root) => ({
      input: root.querySelector('[data-predictive-input]'),
      panel: root.querySelector('[data-predictive-panel]'),
      list: root.querySelector('[data-predictive-list]'),
      empty: root.querySelector('[data-predictive-empty]'),
      status: root.querySelector('[data-predictive-status]'),
      template: root.querySelector('[data-predictive-template]'),
    });

    const stateOf = (root) => {
      if (!states.has(root)) {
        const state = { controller: null, active: -1 };
        state.run = debounce(() => search(root), 250);
        states.set(root, state);
      }
      return states.get(root);
    };

    const options = (root) => [...root.querySelectorAll('[data-predictive-list] [role="option"]')];

    const setActive = (root, index) => {
      const { input } = parts(root);
      const items = options(root);
      items.forEach((item, position) => {
        const active = position === index;
        item.setAttribute('aria-selected', String(active));
        item.classList.toggle('is-active', active);
      });
      stateOf(root).active = index;
      if (items[index]) {
        input.setAttribute('aria-activedescendant', items[index].id);
        items[index].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };

    const setOpen = (root, open) => {
      const { input, panel } = parts(root);
      panel.hidden = !open;
      input.setAttribute('aria-expanded', String(open));
      if (!open) setActive(root, -1);
    };

    /** suggest.json returns prices as decimal strings ("29.00"); formatMoney expects minor units. */
    const toCents = (value) => Math.round(parseFloat(value) * 100);

    const buildImage = (product) => {
      const source = product.featured_image?.url || product.image;
      if (!source) return null;

      const resize = (width) => {
        const url = new URL(source, window.location.origin);
        url.searchParams.set('width', String(width));
        return url.toString();
      };

      // Built in JS because the data comes from JSON; decorative, as the title sits next to it.
      const image = document.createElement('img');
      image.className = 'predictive-search__image';
      image.src = resize(128);
      image.srcset = `${resize(128)} 128w, ${resize(192)} 192w, ${resize(256)} 256w`;
      image.sizes = '64px';
      image.alt = '';
      image.width = 64;
      image.height = 80;
      image.loading = 'lazy';
      return image;
    };

    const buildPrice = (root, container, product) => {
      const price = toCents(product.price_min ?? product.price);
      if (!Number.isFinite(price)) return;
      const compare = toCents(product.compare_at_price_max ?? 0);
      const varies = toCents(product.price_max ?? product.price) > price;

      const current = document.createElement('span');
      current.textContent = varies
        ? textOf(root, 'textFromPrice').replace('[price]', () => formatMoney(price))
        : formatMoney(price);

      if (compare > price && !varies) {
        const regular = document.createElement('s');
        regular.className = 'predictive-search__compare';
        regular.textContent = formatMoney(compare);
        current.className = 'predictive-search__sale';
        container.append(regular, ' ');
      }
      container.append(current);

      if (product.available === false) {
        const soldOut = document.createElement('span');
        soldOut.className = 'predictive-search__sold-out';
        soldOut.textContent = textOf(root, 'textSoldOut');
        container.append(' ', soldOut);
      }
    };

    const buildItem = (root, product, index) => {
      const { panel, template } = parts(root);
      const item = template.content.firstElementChild.cloneNode(true);
      item.id = `${panel.id}-option-${index}`;
      item.querySelector('a').href = product.url;
      item.querySelector('[data-predictive-title]').textContent = product.title;

      const image = buildImage(product);
      if (image) item.querySelector('[data-predictive-media]').append(image);
      buildPrice(root, item.querySelector('[data-predictive-price]'), product);
      return item;
    };

    /** Collections, pages and articles: a plain link with a small type label (image only when the result has one). */
    const buildResource = (root, resource, kind, index) => {
      const { panel, template } = parts(root);
      const item = template.content.firstElementChild.cloneNode(true);
      item.id = `${panel.id}-option-${index}`;
      const link = item.querySelector('a');
      link.href = resource.url;
      item.querySelector('[data-predictive-title]').textContent = resource.title;
      item.querySelector('[data-predictive-price]').textContent = root.dataset[`textType${kind}`] || '';

      const image = buildImage(resource);
      const media = item.querySelector('[data-predictive-media]');
      if (image) {
        media.append(image);
      } else {
        media.remove();
        link.classList.add('predictive-search__link--text');
      }
      return item;
    };

    const buildViewAll = (root, terms, index) => {
      const { panel } = parts(root);
      const url = new URL(root.dataset.searchUrl, window.location.origin);
      url.searchParams.set('q', terms);
      url.searchParams.set('options[prefix]', 'last');

      const item = document.createElement('li');
      item.className = 'predictive-search__item predictive-search__item--all';
      item.id = `${panel.id}-option-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');

      const link = document.createElement('a');
      link.className = 'predictive-search__link predictive-search__all';
      link.href = `${url.pathname}${url.search}`;
      link.tabIndex = -1;
      link.textContent = textOf(root, 'textViewAll').replace('[terms]', () => terms);

      item.append(link);
      return item;
    };

    /** Other result types are capped so products stay the focus of the panel. */
    const OTHER_TYPES_LIMIT = 3;

    const render = (root, results, terms) => {
      const { list, empty, status } = parts(root);
      const { products, collections, pages, articles } = results;
      const total = products.length + collections.length + pages.length + articles.length;
      list.replaceChildren();
      setActive(root, -1);

      if (!total) {
        empty.textContent = textOf(root, 'textNoResults').replace('[terms]', () => terms);
        empty.hidden = false;
        status.textContent = empty.textContent;
        setOpen(root, true);
        return;
      }

      empty.hidden = true;
      const fragment = document.createDocumentFragment();
      let index = 0;
      products.forEach((product) => fragment.append(buildItem(root, product, index++)));
      [
        ['Collection', collections],
        ['Page', pages],
        ['Article', articles],
      ].forEach(([kind, resources]) => {
        resources.forEach((resource) => fragment.append(buildResource(root, resource, kind, index++)));
      });
      fragment.append(buildViewAll(root, terms, index));
      list.append(fragment);

      status.textContent = textOf(root, 'textAvailable');
      setOpen(root, true);
    };

    async function search(root) {
      const { input, status } = parts(root);
      const state = stateOf(root);
      const terms = input.value.trim();

      if (state.controller) state.controller.abort();
      if (!terms) {
        setOpen(root, false);
        return;
      }

      const key = `${root.dataset.url}|${terms.toLowerCase()}`;
      if (cache.has(key)) {
        render(root, cache.get(key), terms);
        return;
      }

      const controller = new AbortController();
      state.controller = controller;
      root.setAttribute('aria-busy', 'true');

      try {
        const params = new URLSearchParams({
          q: terms,
          'resources[type]': 'product,collection,page,article',
          'resources[limit]': root.dataset.limit || '6',
          'resources[limit_scope]': 'each',
          'resources[options][unavailable_products]': 'last',
        });
        const response = await fetch(`${root.dataset.url}?${params}`, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(String(response.status));

        const data = await response.json();
        const found = data.resources?.results || {};
        const results = {
          products: found.products || [],
          collections: (found.collections || []).slice(0, OTHER_TYPES_LIMIT),
          pages: (found.pages || []).slice(0, OTHER_TYPES_LIMIT),
          articles: (found.articles || []).slice(0, OTHER_TYPES_LIMIT),
        };
        cache.set(key, results);
        render(root, results, terms);
      } catch (error) {
        if (error.name === 'AbortError') return;
        // Fail soft: the form still works as a normal search.
        setOpen(root, false);
        status.textContent = textOf(root, 'textError');
      } finally {
        if (state.controller === controller) {
          state.controller = null;
          root.setAttribute('aria-busy', 'false');
        }
      }
    }

    const init = () => {
      document.addEventListener('input', (event) => {
        if (!event.target.matches('[data-predictive-input]')) return;
        const root = event.target.closest('[data-predictive-search]');
        if (root) stateOf(root).run();
      });

      document.addEventListener('keydown', (event) => {
        if (!event.target.matches('[data-predictive-input]')) return;
        const root = event.target.closest('[data-predictive-search]');
        if (!root) return;

        const { panel } = parts(root);
        const items = options(root);
        const { active } = stateOf(root);

        switch (event.key) {
          case 'ArrowDown':
          case 'ArrowUp': {
            if (!items.length) return;
            event.preventDefault();
            if (panel.hidden) setOpen(root, true);
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive(root, (active + step + items.length) % items.length);
            break;
          }
          case 'Enter':
            if (!panel.hidden && items[active]) {
              event.preventDefault();
              window.location.assign(items[active].querySelector('a').href);
            }
            break;
          case 'Escape':
            if (!panel.hidden) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(root, false);
            }
            break;
          default:
        }
      });

      // Reopen the last suggestions when the field regains focus; close when focus or a click lands elsewhere.
      document.addEventListener('focusin', (event) => {
        document.querySelectorAll('[data-predictive-search]').forEach((root) => {
          const { input, list } = parts(root);
          if (root.contains(event.target)) {
            if (event.target === input && input.value.trim() && list.children.length) setOpen(root, true);
          } else {
            setOpen(root, false);
          }
        });
      });

      document.addEventListener('click', (event) => {
        document.querySelectorAll('[data-predictive-search]').forEach((root) => {
          if (!root.contains(event.target)) setOpen(root, false);
        });
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Before / after comparison slider */
  const BeforeAfter = (() => {
    const KEY_STEP = 5;
    let dragging = null;

    const setPosition = (slider, percent) => {
      const value = Math.min(100, Math.max(0, percent));
      const rounded = Math.round(value);
      slider.style.setProperty('--position', String(value));
      const handle = slider.querySelector('[data-before-after-handle]');
      if (handle) handle.setAttribute('aria-valuenow', String(rounded));
      const section = slider.closest('.before-after');
      const readout = section ? section.querySelector('[data-before-after-pct]') : null;
      if (readout) readout.textContent = `${rounded}%`;
    };

    const moveTo = (slider, clientX) => {
      const rect = slider.getBoundingClientRect();
      if (rect.width) setPosition(slider, ((clientX - rect.left) / rect.width) * 100);
    };

    const stop = () => {
      if (!dragging) return;
      dragging.classList.remove('is-dragging');
      dragging = null;
    };

    const init = () => {
      // Pointer events cover mouse, touch and pen. The slider has `touch-action: pan-y`, so vertical swipes
      // still scroll the page while horizontal drags are delivered here.
      document.addEventListener('pointerdown', (event) => {
        const slider = event.target.closest('[data-before-after]');
        if (!slider || (event.pointerType === 'mouse' && event.button !== 0)) return;
        dragging = slider;
        slider.setPointerCapture?.(event.pointerId);
        // A click jumps (animated) to the pointer; touch waits for an actual drag so scrolling never moves it.
        if (event.pointerType === 'mouse') moveTo(slider, event.clientX);
      });

      document.addEventListener('pointermove', (event) => {
        if (!dragging) return;
        dragging.classList.add('is-dragging');
        moveTo(dragging, event.clientX);
      });

      document.addEventListener('pointerup', stop);
      document.addEventListener('pointercancel', stop);

      document.addEventListener('keydown', (event) => {
        const handle = event.target.closest('[data-before-after-handle]');
        if (!handle) return;
        const slider = handle.closest('[data-before-after]');
        const current = Number(handle.getAttribute('aria-valuenow'));
        const targets = {
          ArrowLeft: current - KEY_STEP,
          ArrowDown: current - KEY_STEP,
          ArrowRight: current + KEY_STEP,
          ArrowUp: current + KEY_STEP,
          PageDown: current - KEY_STEP * 2,
          PageUp: current + KEY_STEP * 2,
          Home: 0,
          End: 100,
        };
        if (!(event.key in targets)) return;
        event.preventDefault();
        setPosition(slider, targets[event.key]);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Shoppable image hotspots */
  const Hotspots = (() => {
    const parts = (hotspot) => ({
      toggle: hotspot.querySelector('[data-hotspot-toggle]'),
      popover: hotspot.querySelector('[data-hotspot-popover]'),
    });

    const isOpen = (hotspot) => hotspot.classList.contains('is-open');

    const close = (hotspot, { restoreFocus = false } = {}) => {
      const { toggle, popover } = parts(hotspot);
      if (!toggle || !popover || !isOpen(hotspot)) return;
      hotspot.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      popover.setAttribute('inert', '');
      if (restoreFocus) toggle.focus();
    };

    const closeAll = (options) => {
      document.querySelectorAll('[data-hotspot].is-open').forEach((hotspot) => close(hotspot, options));
    };

    const open = (hotspot, { focus = true } = {}) => {
      const { toggle, popover } = parts(hotspot);
      if (!toggle || !popover || isOpen(hotspot)) return;
      closeAll();
      hotspot.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      popover.removeAttribute('inert');
      if (focus) window.requestAnimationFrame(() => popover.focus({ preventScroll: true }));
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-hotspot-toggle]');
        if (toggle) {
          const hotspot = toggle.closest('[data-hotspot]');
          if (isOpen(hotspot)) close(hotspot, { restoreFocus: true });
          else open(hotspot);
          return;
        }

        const closer = event.target.closest('[data-hotspot-close]');
        if (closer) {
          close(closer.closest('[data-hotspot]'), { restoreFocus: true });
          return;
        }

        if (!event.target.closest('[data-hotspot]')) closeAll();
      });

      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const hotspot = document.querySelector('[data-hotspot].is-open');
        if (hotspot) close(hotspot, { restoreFocus: true });
      });

      document.addEventListener('focusin', (event) => {
        const hotspot = document.querySelector('[data-hotspot].is-open');
        if (hotspot && !hotspot.contains(event.target)) close(hotspot);
      });

      // Theme editor: selecting a pin block previews its product card.
      document.addEventListener('shopify:block:select', (event) => {
        const hotspot = event.target.closest?.('[data-hotspot]');
        if (hotspot) open(hotspot, { focus: false });
      });

      document.addEventListener('shopify:block:deselect', (event) => {
        const hotspot = event.target.closest?.('[data-hotspot]');
        if (hotspot) close(hotspot);
      });
    };

    return { init, closeAll };
  })();

  /* ------------------------------------------------------------------ Collection filters (Storefront Filtering API) */
  const CollectionFilters = (() => {
    const mobileQuery = window.matchMedia('(max-width: 989.98px)');
    const REQUEST_TIMEOUT = 15000;
    const SORT_DEBOUNCE = 150;
    let controller = null;
    let opener = null;

    const results = () => document.querySelector('[data-collection-results]');
    const root = () => document.querySelector('[data-filters]');
    const isDrawerOpen = () => Boolean(root()?.classList.contains('is-open'));

    const setToggleExpanded = (expanded) => {
      document.querySelectorAll('[data-filters-toggle]').forEach((toggle) => {
        toggle.setAttribute('aria-expanded', String(expanded));
      });
    };

    /* ---- Drawer: a bottom sheet below 990px, a static sidebar above (same markup) ---- */
    const closeDrawer = () => {
      const filters = root();
      if (!filters || !isDrawerOpen()) return;
      filters.classList.remove('is-open');
      Overlay.unlock();
      if (mobileQuery.matches) filters.setAttribute('inert', '');
      setToggleExpanded(false);
      const target = opener && opener.isConnected && isVisible(opener) ? opener : document.querySelector('[data-filters-toggle]');
      if (target && isVisible(target)) target.focus();
      opener = null;
    };

    const openDrawer = (trigger) => {
      const filters = root();
      if (!filters || isDrawerOpen()) return;
      opener = trigger;
      filters.removeAttribute('inert');
      filters.classList.add('is-open');
      Overlay.lock();
      setToggleExpanded(true);
      window.requestAnimationFrame(() => filters.querySelector('[data-filters-panel]').focus({ preventScroll: true }));
    };

    /** Keeps ARIA and focusability right for the current viewport (dialog on mobile, plain sidebar on desktop). */
    const sync = () => {
      const filters = root();
      if (!filters) return;
      const panel = filters.querySelector('[data-filters-panel]');
      if (mobileQuery.matches) {
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', filters.getAttribute('aria-label'));
        if (!isDrawerOpen()) filters.setAttribute('inert', '');
      } else {
        panel.removeAttribute('role');
        panel.removeAttribute('aria-modal');
        panel.removeAttribute('aria-label');
        filters.removeAttribute('inert');
        if (isDrawerOpen()) closeDrawer();
      }
    };

    /* ---- Filtering ---- */
    const buildUrl = (form) => {
      const params = new URLSearchParams();
      new FormData(form).forEach((value, key) => {
        if (String(value).trim() !== '') params.append(key, value);
      });
      const query = params.toString();
      return `${form.getAttribute('action') || window.location.pathname}${query ? `?${query}` : ''}`;
    };

    const focusKey = () => {
      const active = document.activeElement;
      if (!active || !results()?.closest('[data-collection]')?.contains(active)) return null;
      if (active.id) return `#${CSS.escape(active.id)}`;
      if (active.name && active.value) return `[name="${CSS.escape(active.name)}"][value="${CSS.escape(active.value)}"]`;
      return null;
    };

    /**
     * Updates the toolbar in place. The sort <select> must stay the very same element: replacing it while it has
     * focus (the native picker on iOS Safari, or arrow-key navigation on desktop) leaves the browser attached to a
     * detached node, so the next change is lost. Only its value, the product count and the filter button label move.
     */
    const syncToolbar = (toolbar, nextToolbar) => {
      const select = toolbar.querySelector('[data-sort-select]');
      const nextSelect = nextToolbar.querySelector('[data-sort-select]');
      const toggle = toolbar.querySelector('[data-filters-toggle]');
      const nextToggle = nextToolbar.querySelector('[data-filters-toggle]');

      // A different set of controls (for example the sort disappears with a single product): replace it all.
      if (Boolean(select) !== Boolean(nextSelect) || Boolean(toggle) !== Boolean(nextToggle)) {
        toolbar.replaceWith(nextToolbar);
        return;
      }

      const count = toolbar.querySelector('[data-collection-count]');
      const nextCount = nextToolbar.querySelector('[data-collection-count]');
      if (count && nextCount) count.textContent = nextCount.textContent;
      if (toggle && nextToggle) toggle.textContent = nextToggle.textContent;
      if (select && nextSelect && select.value !== nextSelect.value) select.value = nextSelect.value;
    };

    /** Swaps the grid, active filters and pagination for the server's version, keeping the toolbar controls alive. */
    const swapResults = (region, nextResults) => {
      const toolbar = region.querySelector('.collection__toolbar');
      const nextToolbar = nextResults.querySelector('.collection__toolbar');
      if (!toolbar || !nextToolbar || toolbar.parentElement !== region) {
        region.innerHTML = nextResults.innerHTML;
        return;
      }

      syncToolbar(toolbar, nextToolbar);
      // syncToolbar keeps the live toolbar, or swaps in the server's when the set of controls changed.
      const live = toolbar.isConnected ? toolbar : nextToolbar;
      // Everything the server sent EXCEPT its toolbar: the toolbar is already on the page (live), never add it twice.
      const markup = [...nextResults.children]
        .filter((child) => child !== nextToolbar)
        .map((child) => child.outerHTML)
        .join('');

      [...region.children].forEach((child) => {
        if (child !== live) child.remove();
      });
      live.insertAdjacentHTML('afterend', markup);
    };

    /** Re-renders the grid and the filters from the server (Section Rendering API) and syncs the address bar. */
    const update = async (url, { push = true } = {}) => {
      const region = results();
      if (!region) {
        window.location.assign(url);
        return;
      }

      const sectionId = region.closest('[data-collection]').dataset.sectionId;
      const requestUrl = new URL(url, window.location.origin);
      requestUrl.searchParams.set('section_id', sectionId);

      // The latest choice always wins: an older request still in flight is cancelled, never rendered.
      if (controller) controller.abort();
      const current = new AbortController();
      controller = current;
      region.setAttribute('aria-busy', 'true');

      // A request that never answers (a phone that lost its connection) must not leave the grid dimmed forever.
      let timedOut = false;
      const watchdog = window.setTimeout(() => {
        timedOut = true;
        current.abort();
      }, REQUEST_TIMEOUT);

      try {
        const response = await fetch(requestUrl.toString(), { signal: current.signal });
        if (!response.ok) throw new Error(String(response.status));
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const nextResults = doc.querySelector('[data-collection-results]');
        if (!nextResults) throw new Error('missing results');

        const focusSelector = focusKey();
        const openGroups = new Set(
          [...document.querySelectorAll('[data-filters] [data-filter-id][open]')].map((group) => group.dataset.filterId)
        );

        swapResults(region, nextResults);

        const body = document.querySelector('[data-filters-body]');
        const nextBody = doc.querySelector('[data-filters-body]');
        if (body && nextBody) {
          body.innerHTML = nextBody.innerHTML;
          body.querySelectorAll('[data-filter-id]').forEach((group) => {
            if (openGroups.has(group.dataset.filterId)) group.setAttribute('open', '');
          });
        }
        setToggleExpanded(isDrawerOpen());

        const cleanUrl = new URL(requestUrl);
        cleanUrl.searchParams.delete('section_id');
        if (push) window.history.pushState({ collectionFilters: true }, '', `${cleanUrl.pathname}${cleanUrl.search}`);

        announce(region.querySelector('[data-collection-count]')?.textContent.trim());
        if (focusSelector) document.querySelector(focusSelector)?.focus({ preventScroll: true });
      } catch (error) {
        // Cancelled by a newer choice: that request owns the busy state now.
        if (error.name === 'AbortError' && !timedOut) return;
        window.location.assign(url); // fail soft: a normal page load always works
      } finally {
        window.clearTimeout(watchdog);
        if (controller === current) {
          controller = null;
          region.setAttribute('aria-busy', 'false');
        }
      }
    };

    const init = () => {
      sync();
      mobileQuery.addEventListener('change', sync);

      let priceTimer;
      let sortTimer;
      document.addEventListener('change', (event) => {
        const form = event.target.closest('[data-filters-form]');
        if (form) {
          if (event.target.matches('[data-filter-price]')) {
            window.clearTimeout(priceTimer);
            priceTimer = window.setTimeout(() => update(buildUrl(form)), 400);
          } else {
            update(buildUrl(form));
          }
          return;
        }

        const sort = event.target.closest('[data-sort-select]');
        if (sort && results()) {
          // iOS Safari can report several changes in a row while its picker wheel turns, and desktop browsers fire
          // one per arrow key: only the value the shopper settles on is requested (read when the timer fires).
          window.clearTimeout(sortTimer);
          sortTimer = window.setTimeout(() => {
            const url = new URL(window.location.href);
            url.searchParams.set('sort_by', sort.value);
            url.searchParams.delete('page');
            url.searchParams.delete('section_id');
            update(`${url.pathname}${url.search}`);
          }, SORT_DEBOUNCE);
        }
      });

      // Enter inside a price field.
      document.addEventListener('submit', (event) => {
        const form = event.target.closest('[data-filters-form]');
        if (!form) return;
        event.preventDefault();
        update(buildUrl(form));
      });

      document.addEventListener('click', (event) => {
        const link = event.target.closest('[data-filter-link]');
        if (link && results()) {
          event.preventDefault();
          update(link.getAttribute('href'));
          return;
        }

        const toggle = event.target.closest('[data-filters-toggle]');
        if (toggle) {
          openDrawer(toggle);
          return;
        }

        if (event.target.closest('[data-filters-close]')) closeDrawer();
      });

      document.addEventListener('keydown', (event) => {
        if (!isDrawerOpen()) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          closeDrawer();
          return;
        }
        if (event.key !== 'Tab') return;

        const panel = root().querySelector('[data-filters-panel]');
        const items = [...panel.querySelectorAll(FOCUSABLE)].filter(isVisible);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });

      window.addEventListener('popstate', () => {
        if (results()) update(`${window.location.pathname}${window.location.search}`, { push: false });
      });
    };

    return { init, sync };
  })();

  /* ------------------------------------------------------------------ Product recommendations + bundle */
  const Recommendations = (() => {
    let observer = null;

    /** Current variant of the product page: id, price (minor units) and availability. */
    const mainVariant = (container) => {
      const idInput = document.querySelector('form[data-product-form] input[name="id"]');
      const id = idInput ? idInput.value : container.dataset.mainVariantId;
      let price = Number(container.dataset.mainPrice);
      let available = container.dataset.mainAvailable === 'true';

      const json = document.querySelector('[data-variants-json]');
      if (json) {
        try {
          const variant = JSON.parse(json.textContent).find((candidate) => String(candidate.id) === String(id));
          if (variant) {
            price = Number(variant.price);
            available = Boolean(variant.available);
          }
        } catch (error) {
          // Keep the server-rendered values.
        }
      }
      return { id, price, available };
    };

    const updateBundle = (container) => {
      const form = container.querySelector('[data-bundle]');
      if (!form) return;

      const main = mainVariant(container);
      const selected = [...form.querySelectorAll('.bundle__check')].filter((check) => check.checked);
      const total = selected.reduce((sum, check) => sum + Number(check.dataset.price), main.price);

      form.querySelector('[data-bundle-total]').textContent = formatMoney(total);
      const submit = form.querySelector('[data-bundle-submit]');
      submit.querySelector('[data-bundle-label]').textContent = textOf(submit, 'label').replace('[count]', () => String(selected.length + 1));
      submit.disabled = !main.available || selected.length === 0;
    };

    /** Fetches the section with the `recommendations` object filled in and swaps its content in. */
    const load = async (container) => {
      if (container.dataset.state) return;
      container.dataset.state = 'loading';

      try {
        const response = await fetch(container.dataset.url);
        if (!response.ok) throw new Error(String(response.status));
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const inner = doc.querySelector('[data-recommendations] .recommendations__inner');

        // Nothing to recommend: leave the container empty (no heading, no gap).
        container.dataset.state = inner ? 'loaded' : 'empty';
        if (!inner) return;

        container.querySelector('.recommendations__inner')?.remove();
        container.prepend(inner);

        const template = container.querySelector('template[data-bundle-main]');
        const list = container.querySelector('[data-bundle-list]');
        if (template && list) list.prepend(template.content.cloneNode(true));
        updateBundle(container);
      } catch (error) {
        container.dataset.state = 'error';
      }
    };

    /** Loads each container shortly before it scrolls into view. */
    const scan = () => {
      const containers = document.querySelectorAll('[data-recommendations]:not([data-state])');
      if (!('IntersectionObserver' in window)) {
        containers.forEach(load);
        return;
      }
      if (!observer) {
        observer = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (!entry.isIntersecting) return;
              observer.unobserve(entry.target);
              load(entry.target);
            });
          },
          { rootMargin: '400px 0px' }
        );
      }
      containers.forEach((container) => observer.observe(container));
    };

    const refresh = () => {
      document.querySelectorAll('[data-recommendations]').forEach(updateBundle);
    };

    const init = () => {
      scan();

      document.addEventListener('change', (event) => {
        const check = event.target.closest('.bundle__check');
        if (check) updateBundle(check.closest('[data-recommendations]'));
      });

      document.addEventListener('submit', async (event) => {
        const form = event.target.closest('[data-bundle]');
        if (!form) return;
        event.preventDefault();

        const submit = form.querySelector('[data-bundle-submit]');
        const error = form.querySelector('[data-bundle-error]');
        if (submit.getAttribute('aria-busy') === 'true') return;

        const main = mainVariant(form.closest('[data-recommendations]'));
        const items = [
          { id: Number(main.id), quantity: 1 },
          ...[...form.querySelectorAll('.bundle__check:checked')].map((check) => ({ id: Number(check.value), quantity: 1 })),
        ];

        submit.setAttribute('aria-busy', 'true');
        submit.classList.add('is-loading');
        error.hidden = true;
        try {
          await Cart.addItems(items);
          if (Panels.has('cart')) Panels.get('cart').open(event.submitter || submit);
        } catch (failure) {
          error.textContent = failure.message || strings.error;
          error.hidden = false;
        } finally {
          submit.removeAttribute('aria-busy');
          submit.classList.remove('is-loading');
        }
      });
    };

    return { init, scan, refresh };
  })();

  /* ------------------------------------------------------------------ Country / language selector */
  const LocalizationForm = (() => {
    const init = () => {
      // Each selector sits in its own native localization form: submit as soon as a value is chosen.
      document.addEventListener('change', (event) => {
        const select = event.target.closest('[data-localization-select]');
        if (select) select.closest('form').submit();
      });
    };
    return { init };
  })();

  /* ------------------------------------------------------------------ Promo countdown */
  const Countdown = (() => {
    const intervals = new WeakMap();
    const pad = (value) => String(value).padStart(2, '0');

    const stop = (root) => {
      window.clearInterval(intervals.get(root));
      intervals.delete(root);
    };

    const expire = (root) => {
      stop(root);
      const timer = root.querySelector('[data-countdown-timer]');
      const expired = root.querySelector('[data-countdown-expired]');
      if (timer) timer.hidden = true;
      if (expired) expired.hidden = false; // role="status": announced once
      // Never hide the section inside the theme editor, or merchants could not edit it any more.
      if (root.hasAttribute('data-hide-expired') && !window.Shopify?.designMode) root.hidden = true;
    };

    const tick = (root) => {
      if (!root.isConnected) {
        stop(root);
        return;
      }
      const end = Date.parse(root.dataset.end);
      const timer = root.querySelector('[data-countdown-timer]');
      if (Number.isNaN(end) || !timer) {
        if (timer) timer.hidden = true;
        stop(root);
        return;
      }

      const remaining = end - Date.now();
      if (remaining <= 0) {
        expire(root);
        return;
      }

      const total = Math.floor(remaining / 1000);
      const values = {
        days: Math.floor(total / 86400),
        hours: Math.floor((total % 86400) / 3600),
        minutes: Math.floor((total % 3600) / 60),
        seconds: total % 60,
      };
      Object.entries(values).forEach(([unit, value]) => {
        const element = root.querySelector(`[data-countdown-${unit}]`);
        if (element) element.textContent = unit === 'days' ? String(value) : pad(value);
      });
    };

    const scan = () => {
      document.querySelectorAll('[data-countdown][data-end]:not([data-countdown-active])').forEach((root) => {
        root.setAttribute('data-countdown-active', '');
        tick(root);
        if (root.isConnected && !root.hidden) intervals.set(root, window.setInterval(() => tick(root), 1000));
      });
    };

    return { scan };
  })();

  /* ------------------------------------------------------------------ Autoplay background video */
  const AutoplayVideo = (() => {
    const loaders = new WeakMap(); // <video> -> function that picks a rendition, loads it and starts it

    const setState = (root, playing) => {
      const toggle = root.querySelector('[data-video-toggle]');
      if (!toggle) return;
      toggle.classList.toggle('is-paused', !playing);
      toggle.setAttribute('aria-label', playing ? textOf(toggle, 'labelPause') : textOf(toggle, 'labelPlay'));
    };

    /** Data Saver or a 2G connection: the poster image is enough, the visitor can still press play. */
    const savesData = () => {
      const connection = navigator.connection;
      return Boolean(connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || '')));
    };

    /** Phones get the lightest rendition that is still sharp (360p or more); larger screens get the best one. */
    const pickSource = (sources) => {
      const sorted = sources.filter((source) => source && source.url).sort((a, b) => a.height - b.height);
      if (!sorted.length) return null;
      if (window.matchMedia('(max-width: 749.98px)').matches) {
        return sorted.find((source) => source.height >= 360) || sorted[sorted.length - 1];
      }
      return sorted[sorted.length - 1];
    };

    const whenLoaded = (callback) => {
      const run = () => {
        if ('requestIdleCallback' in window) window.requestIdleCallback(callback, { timeout: 2500 });
        else window.setTimeout(callback, 1200);
      };
      if (document.readyState === 'complete') run();
      else window.addEventListener('load', run, { once: true });
    };

    /** Background video whose file is chosen and fetched by script, after the page has loaded. */
    const prepareLazy = (root, video) => {
      let sources = [];
      try {
        sources = JSON.parse(video.dataset.videoSources || '[]');
      } catch (error) {
        sources = [];
      }
      const source = pickSource(sources);
      if (!source) return;

      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        video.src = source.url;
        const attempt = video.play();
        if (attempt) attempt.catch(() => setState(root, false));
      };
      loaders.set(video, start);

      video.addEventListener('playing', () => root.classList.add('is-video-playing'));
      video.addEventListener('play', () => setState(root, true));
      video.addEventListener('pause', () => setState(root, false));
      setState(root, false); // until it really plays, the button offers "play"

      if (prefersReducedMotion() || savesData()) return;

      // Only once the page has loaded, and only when the banner is on screen or about to be.
      whenLoaded(() => {
        if (!('IntersectionObserver' in window)) {
          start();
          return;
        }
        const observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            start();
          },
          { rootMargin: '200px 0px' }
        );
        observer.observe(root);
      });
    };

    const prepare = (root) => {
      const video = root.querySelector('video');
      if (!video) return;

      if (video.hasAttribute('data-video-sources')) {
        prepareLazy(root, video);
        return;
      }

      video.muted = true;
      video.loop = true;
      video.setAttribute('playsinline', '');
      video.addEventListener('play', () => setState(root, true));
      video.addEventListener('pause', () => setState(root, false));

      if (prefersReducedMotion()) {
        video.pause();
        setState(root, false);
        return;
      }
      const attempt = video.play();
      // Autoplay can be blocked (data saver, low power mode): show the play state instead of a frozen "pause" button.
      if (attempt) attempt.catch(() => setState(root, false));
    };

    const scan = () => {
      document.querySelectorAll('[data-autoplay-video]:not([data-video-ready])').forEach((root) => {
        root.setAttribute('data-video-ready', '');
        prepare(root);
      });
    };

    const init = () => {
      scan();
      document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-video-toggle]');
        if (!toggle) return;
        const video = toggle.closest('[data-autoplay-video]')?.querySelector('video');
        if (!video) return;
        const start = loaders.get(video);
        if (start && !video.src) start(); // not loaded yet (reduced motion, Data Saver, or still waiting): load it now
        else if (video.paused) video.play();
        else video.pause();
      });
    };

    return { init, scan };
  })();

  /* ------------------------------------------------------------------ Cart drawer: product suggestions */
  const CartUpsell = (() => {
    const cache = new Map(); // data-key (product ids in the cart) -> { html, source }
    let pendingKey = null;

    const container = () => document.querySelector('[data-cart-upsell]');

    const apply = (element, entry) => {
      element.innerHTML = entry.html;
      element.dataset.source = entry.source;
    };

    /**
     * Swaps the server-rendered fallback for complementary products from the Product Recommendations API.
     * Only fetches while the drawer is open (never on page load) and remembers the answer per cart content.
     */
    const refresh = async () => {
      const element = container();
      if (!element) return;

      const key = element.dataset.key;
      if (cache.has(key)) {
        apply(element, cache.get(key));
        return;
      }
      if (!Panels.get('cart')?.isOpen() || pendingKey === key) return;

      pendingKey = key;
      try {
        const response = await fetch(element.dataset.url);
        if (!response.ok) throw new Error(String(response.status));
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const next = doc.querySelector('[data-cart-upsell]');
        if (!next) return;

        const entry = { html: next.innerHTML, source: next.dataset.source };
        cache.set(key, entry);
        const current = container();
        if (current && current.dataset.key === key) apply(current, entry);
      } catch (error) {
        // Keep the fallback collection (or nothing): suggestions are an enhancement, never a requirement.
      } finally {
        pendingKey = null;
      }
    };

    const init = () => {
      document.addEventListener('panel:open', (event) => {
        if (event.detail?.name === 'cart') refresh();
      });
    };

    return { init, refresh };
  })();

  /* ------------------------------------------------------------------ Cart: order note */
  const CartExtras = (() => {
    const init = () => {
      // The note autosaves when the field loses focus, silently (no re-render, so typing is never interrupted).
      document.addEventListener('change', async (event) => {
        const note = event.target.closest('[data-cart-note]');
        if (note) {
          try {
            await Cart.update({ note: note.value }, { renderSections: false });
            announce(strings.note_saved);
          } catch (error) {
            announce(strings.error);
          }
          return;
        }
        const attr = event.target.closest('[data-cart-attribute]');
        if (attr) {
          const key = attr.dataset.cartAttribute;
          const val = attr.type === 'checkbox' ? (attr.checked ? attr.value || 'Yes' : '') : attr.value;
          try {
            await Cart.update({ attributes: { [key]: val } }, { renderSections: false });
            announce(strings.cart_updated);
          } catch (error) {
            announce(strings.error);
          }
        }
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Account: address forms */
  const AddressForm = (() => {
    /**
     * Fills the province select from the selected country's data-provinces (set by {{ all_country_option_tags }})
     * and hides it when the country has none. The select is disabled while hidden so it is not submitted.
     */
    const syncProvinces = (country) => {
      const form = country.closest('form');
      const province = form?.querySelector('[data-address-province]');
      const field = form?.querySelector('[data-address-province-field]');
      if (!province || !field) return;

      let provinces = [];
      try {
        provinces = JSON.parse(country.options[country.selectedIndex]?.dataset.provinces || '[]');
      } catch (error) {
        provinces = [];
      }

      province.replaceChildren(...provinces.map(([value, label]) => new Option(label, value)));

      // The saved province only applies on first render; after that the customer is choosing.
      const saved = province.dataset.default;
      if (saved && provinces.some(([value]) => value === saved)) province.value = saved;
      delete province.dataset.default;

      field.hidden = provinces.length === 0;
      province.disabled = provinces.length === 0;
    };

    const scan = () => {
      document.querySelectorAll('[data-address-country]').forEach((country) => {
        const saved = country.dataset.default;
        if (saved) country.value = saved;
        syncProvinces(country);
      });
    };

    const init = () => {
      scan();

      document.addEventListener('change', (event) => {
        const country = event.target.closest('[data-address-country]');
        if (country) syncProvinces(country);
      });

      // Destructive forms (delete address) ask for confirmation first.
      document.addEventListener('submit', (event) => {
        const form = event.target.closest('form[data-confirm]');
        if (form && !window.confirm(textOf(form, 'confirm'))) event.preventDefault();
      });
    };

    return { init, scan };
  })();

  /* ------------------------------------------------------------------ Routine phase filter */
  const RoutineFilter = (() => {
    const apply = (section, phase) => {
      section.querySelectorAll('[data-phase-filter]').forEach((btn) => {
        btn.setAttribute('aria-pressed', btn.dataset.phaseFilter === phase ? 'true' : 'false');
      });
      section.querySelectorAll('[data-routine-step]').forEach((step) => {
        const stepPhase = step.dataset.routinePhase || 'am_pm';
        const visible = phase === 'all' || stepPhase === 'am_pm' || stepPhase === phase;
        const wasHidden = step.hidden;
        step.hidden = !visible;
        step.classList.toggle('is-revealing', visible && wasHidden);
      });
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-phase-filter]');
        if (!btn) return;
        const section = btn.closest('[data-routine-section]');
        if (!section) return;
        apply(section, btn.dataset.phaseFilter || 'all');
      });

      // Theme editor: ensure a selected routine step is visible even if a phase filter hid it.
      document.addEventListener('shopify:block:select', (event) => {
        const step = event.target.closest('[data-routine-step]');
        if (!step || !step.hidden) return;
        const section = step.closest('[data-routine-section]');
        if (section) apply(section, 'all');
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Ingredient spotlight tabs */
  const IngredientTabs = (() => {
    const activate = (section, index, moveFocus = false) => {
      const tabs = Array.from(section.querySelectorAll('[data-ingredient-tab]'));
      const panels = Array.from(section.querySelectorAll('[data-ingredient-panel]'));
      if (!tabs.length) return;
      const safeIndex = ((index % tabs.length) + tabs.length) % tabs.length;

      tabs.forEach((tab, i) => {
        const active = i === safeIndex;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.tabIndex = active ? 0 : -1;
        if (active && moveFocus) tab.focus();
      });

      panels.forEach((panel, i) => {
        panel.hidden = i !== safeIndex;
      });
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-ingredient-tab]');
        if (!tab) return;
        const section = tab.closest('[data-ingredient-spotlight]');
        if (!section) return;
        activate(section, Number(tab.dataset.ingredientTab), false);
      });

      document.addEventListener('keydown', (event) => {
        const tab = event.target.closest('[data-ingredient-tab]');
        if (!tab) return;
        const section = tab.closest('[data-ingredient-spotlight]');
        if (!section) return;
        const tabs = Array.from(section.querySelectorAll('[data-ingredient-tab]'));
        const current = tabs.indexOf(tab);
        if (current < 0) return;

        let next = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = current + 1;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = current - 1;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;

        if (next !== null) {
          event.preventDefault();
          activate(section, next, true);
        }
      });

      // Theme editor: selecting an ingredient block switches the spotlight to that monograph.
      document.addEventListener('shopify:block:select', (event) => {
        const panel = event.target.closest('[data-ingredient-panel]');
        if (!panel) return;
        const section = panel.closest('[data-ingredient-spotlight]');
        if (!section) return;
        activate(section, Number(panel.dataset.ingredientPanel), false);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Smooth native accordions */
  const SmoothDetails = (() => {
    const SELECTOR = 'details.accordion, details.faq__item, details.filter, details.cart-extra';
    const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const animations = new WeakMap();

    const prefersReduced = () =>
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const cleanup = (details) => {
      details.style.height = '';
      details.style.overflow = '';
      animations.delete(details);
    };

    const animateHeight = (details, from, to, duration, onFinish) => {
      const running = animations.get(details);
      if (running) running.cancel();

      details.style.overflow = 'hidden';
      const anim = details.animate(
        [{ height: `${from}px` }, { height: `${to}px` }],
        { duration, easing: EASE }
      );
      animations.set(details, anim);
      anim.onfinish = () => {
        if (onFinish) onFinish();
        cleanup(details);
      };
      anim.oncancel = () => cleanup(details);
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        if (prefersReduced() || !Element.prototype.animate) return;
        const summary = event.target.closest('summary');
        if (!summary) return;
        const details = summary.parentElement;
        if (!details || !details.matches(SELECTOR)) return;

        event.preventDefault();

        if (details.open) {
          const from = details.offsetHeight;
          const to = summary.offsetHeight;
          animateHeight(details, from, to, 280, () => {
            details.open = false;
          });
        } else {
          const from = details.offsetHeight;
          details.open = true;
          const to = details.offsetHeight;
          animateHeight(details, from, to, 320);
        }
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Skin goal matcher tabs */
  const GoalMatcher = (() => {
    const activate = (section, index, moveFocus = false) => {
      const tabs = Array.from(section.querySelectorAll('[data-goal-tab]'));
      const panels = Array.from(section.querySelectorAll('[data-goal-panel]'));
      if (!tabs.length) return;
      const safeIndex = ((index % tabs.length) + tabs.length) % tabs.length;

      tabs.forEach((tab, i) => {
        const active = i === safeIndex;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.tabIndex = active ? 0 : -1;
        if (active && moveFocus) tab.focus();
      });

      panels.forEach((panel, i) => {
        panel.hidden = i !== safeIndex;
      });
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-goal-tab]');
        if (!tab) return;
        const section = tab.closest('[data-goal-matcher]');
        if (!section) return;
        activate(section, Number(tab.dataset.goalTab), false);
      });

      document.addEventListener('keydown', (event) => {
        const tab = event.target.closest('[data-goal-tab]');
        if (!tab) return;
        const section = tab.closest('[data-goal-matcher]');
        if (!section) return;
        const tabs = Array.from(section.querySelectorAll('[data-goal-tab]'));
        const current = tabs.indexOf(tab);
        if (current < 0) return;

        let next = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = current + 1;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = current - 1;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;

        if (next !== null) {
          event.preventDefault();
          activate(section, next, true);
        }
      });

      document.addEventListener('shopify:block:select', (event) => {
        const panel = event.target.closest('[data-goal-panel]');
        if (!panel) return;
        const section = panel.closest('[data-goal-matcher]');
        if (!section) return;
        activate(section, Number(panel.dataset.goalPanel), false);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Texture layering AM/PM filter */
  const TextureLayering = (() => {
    const apply = (section, phase) => {
      section.querySelectorAll('[data-layer-filter]').forEach((btn) => {
        btn.setAttribute('aria-pressed', btn.dataset.layerFilter === phase ? 'true' : 'false');
      });
      section.querySelectorAll('[data-texture-card]').forEach((card) => {
        const cardPhase = card.dataset.layerPhase || 'am_pm';
        const visible = phase === 'all' || cardPhase === 'am_pm' || cardPhase === phase;
        const wasHidden = card.hidden;
        card.hidden = !visible;
        card.classList.toggle('is-revealing', visible && wasHidden);
      });
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-layer-filter]');
        if (!btn) return;
        const section = btn.closest('[data-texture-layering]');
        if (!section) return;
        apply(section, btn.dataset.layerFilter || 'all');
      });

      document.addEventListener('shopify:block:select', (event) => {
        const card = event.target.closest('[data-texture-card]');
        if (!card || !card.hidden) return;
        const section = card.closest('[data-texture-layering]');
        if (section) apply(section, 'all');
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Discreet editorial viewport reveal */
  const EditorialReveal = (() => {
    let observer = null;

    const prefersReduced = () =>
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const revealAll = (root = document) => {
      root.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-revealed'));
    };

    const scan = (root = document) => {
      const targets = Array.from(root.querySelectorAll('[data-reveal]:not(.is-revealed)'));
      if (!targets.length) return;

      if (prefersReduced() || !('IntersectionObserver' in window) || (window.Shopify && window.Shopify.designMode)) {
        revealAll(root);
        return;
      }

      if (!observer) {
        observer = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (!entry.isIntersecting) return;
              entry.target.classList.add('is-revealed');
              observer.unobserve(entry.target);
            });
          },
          { rootMargin: '0px 0px -8% 0px', threshold: 0.05 }
        );
      }

      targets.forEach((el) => observer.observe(el));
    };

    const init = () => scan(document);

    return { init, scan };
  })();


  /* ------------------------------------------------------------------ Formulation Matrix (filter & sort) */
  const FormulationMatrix = (() => {
    const apply = (section) => {
      const body = section.querySelector('[data-matrix-body]');
      if (!body) return;
      const activeBtn = section.querySelector('[data-matrix-filter].is-active');
      const filter = activeBtn ? activeBtn.dataset.matrixFilter : 'all';
      const sortEl = section.querySelector('[data-matrix-sort]');
      const sortBy = sortEl ? sortEl.value : 'index';
      const rows = [...body.querySelectorAll('[data-matrix-row]')];

      rows.sort((a, b) => {
        if (sortBy === 'ph') {
          return (parseFloat(a.dataset.ph) || 99) - (parseFloat(b.dataset.ph) || 99);
        }
        if (sortBy === 'weight') {
          return (Number(a.dataset.weightRank) || 0) - (Number(b.dataset.weightRank) || 0);
        }
        return (Number(a.dataset.index) || 0) - (Number(b.dataset.index) || 0);
      });

      let visibleIdx = 0;
      rows.forEach((row) => {
        const visible = filter === 'all' || row.dataset.weight === filter;
        row.hidden = !visible;
        if (visible) {
          row.style.setProperty('--stagger-i', String(visibleIdx));
          visibleIdx += 1;
          row.classList.remove('is-matrix-flash');
          void row.offsetWidth;
          row.classList.add('is-matrix-flash');
        }
        body.appendChild(row);
      });
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-matrix-filter]');
        if (!btn) return;
        const section = btn.closest('[data-formulation-matrix]');
        if (!section) return;
        section.querySelectorAll('[data-matrix-filter]').forEach((el) => {
          const on = el === btn;
          el.classList.toggle('is-active', on);
          el.setAttribute('aria-pressed', String(on));
        });
        apply(section);
      });

      document.addEventListener('change', (event) => {
        const select = event.target.closest('[data-matrix-sort]');
        if (!select) return;
        const section = select.closest('[data-formulation-matrix]');
        if (section) apply(section);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Collection View Switcher (Grid / Matrix) */
  const CollectionViewSwitcher = (() => {
    const STORAGE_KEY = 'mirel_collection_view';

    const setView = (section, mode, persist = true) => {
      if (!section || (mode !== 'grid' && mode !== 'matrix')) return;
      section.dataset.collectionView = mode;
      section.querySelectorAll('[data-view-mode]').forEach((btn) => {
        const active = btn.dataset.viewMode === mode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      if (persist) {
        try {
          window.sessionStorage.setItem(STORAGE_KEY, mode);
        } catch (e) {
          /* ignore storage restrictions */
        }
      }
    };

    const sync = () => {
      let saved = null;
      try {
        saved = window.sessionStorage.getItem(STORAGE_KEY);
      } catch (e) {
        saved = null;
      }
      document.querySelectorAll('[data-collection]').forEach((section) => {
        const mode = saved || section.dataset.collectionView || 'grid';
        setView(section, mode, false);
      });
    };

    const init = () => {
      sync();
      document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-view-mode]');
        if (!btn) return;
        const section = btn.closest('[data-collection]');
        if (!section) return;
        setView(section, btn.dataset.viewMode, true);
      });
    };

    return { init, sync };
  })();

  /* ------------------------------------------------------------------ Sticky Mobile Variant Selector Sync */
  const StickyVariantSync = (() => {
    const init = () => {
      document.addEventListener('change', (event) => {
        const select = event.target.closest('[data-sticky-variant-select]');
        if (!select) return;
        const section = select.closest('[data-product-section]');
        const picker = section?.querySelector('[data-variant-picker]');
        if (!picker) return;
        const variantsJson = picker.querySelector('[data-variants-json]');
        if (!variantsJson) return;
        let variants = [];
        try {
          variants = JSON.parse(variantsJson.textContent);
        } catch (e) {
          return;
        }
        const target = variants.find((v) => String(v.id) === String(select.value));
        if (!target || !Array.isArray(target.options)) return;
        const groups = [...picker.querySelectorAll('fieldset')];
        target.options.forEach((optVal, idx) => {
          const group = groups[idx];
          if (!group) return;
          const radio = [...group.querySelectorAll('input[type="radio"]')].find((r) => r.value === optVal);
          if (radio && !radio.checked) {
            radio.checked = true;
          }
        });
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    return { init };
  })();


  /* ------------------------------------------------------------------ Header Glass & Reading Progress */
  const HeaderScroll = (() => {
    let ticking = false;

    const update = () => {
      ticking = false;
      const y = window.scrollY || window.pageYOffset || 0;
      const header = document.querySelector('[data-header]');
      if (header) {
        header.classList.toggle('is-scrolled', y > 24);
      }
      const bar = document.querySelector('[data-scroll-progress]');
      if (bar) {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const p = Math.min(1, Math.max(0, y / max));
        bar.style.setProperty('--scroll-progress', p.toFixed(4));
      }
    };

    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    };

    const init = () => {
      update();
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
    };

    return { init, update };
  })();

  /* ------------------------------------------------------------------ Curtain & Staggered Kinetic Reveals */
  const KineticChoreography = (() => {
    let observer = null;
    const isReduced = () =>
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
      Boolean(window.Shopify && window.Shopify.designMode);

    const revealElement = (el) => {
      el.classList.add('is-in-view');
      const children = el.querySelectorAll('[data-stagger-item]');
      children.forEach((child, index) => {
        child.style.setProperty('--stagger-i', String(Math.min(index, 12)));
        child.classList.add('is-in-view');
      });
    };

    const scan = (root = document) => {
      const targets = [
        ...root.querySelectorAll('[data-curtain]:not(.is-in-view), [data-stagger]:not(.is-in-view), [data-kinetic]:not(.is-in-view)')
      ];
      if (!targets.length) return;
      if (isReduced() || !('IntersectionObserver' in window)) {
        targets.forEach(revealElement);
        return;
      }
      if (!observer) {
        observer = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (!entry.isIntersecting) return;
              revealElement(entry.target);
              observer.unobserve(entry.target);
            });
          },
          { rootMargin: '0px 0px -6% 0px', threshold: 0.08 }
        );
      }
      targets.forEach((el) => observer.observe(el));
    };

    const init = () => {
      // Trigger hero load-in immediately on next animation frame
      window.requestAnimationFrame(() => {
        document.querySelectorAll('[data-hero-animate]').forEach((el) => el.classList.add('is-loaded'));
      });
      scan(document);
    };

    return { init, scan };
  })();

  /* ------------------------------------------------------------------ GPU Scroll Parallax Engine */
  const ParallaxEngine = (() => {
    let rafId = 0;

    const tick = () => {
      rafId = 0;
      if (window.innerWidth < 750) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const vh = window.innerHeight || 800;
      document.querySelectorAll('[data-parallax]').forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.bottom < -120 || rect.top > vh + 120) return;
        const speed = parseFloat(el.dataset.parallax) || 24;
        const progress = ((rect.top + rect.height * 0.5) / vh) - 0.5;
        const offset = Math.max(-speed, Math.min(speed, progress * speed * -1.4));
        el.style.setProperty('--parallax-y', `${offset.toFixed(1)}px`);
      });
    };

    const schedule = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const init = () => {
      tick();
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', schedule, { passive: true });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Sticky Monograph Chapters */
  const StickyMonograph = (() => {
    const activate = (section, index) => {
      const chapters = [...section.querySelectorAll('[data-monograph-chapter]')];
      const slides = [...section.querySelectorAll('[data-monograph-slide]')];
      const total = chapters.length || 1;
      chapters.forEach((ch, i) => ch.classList.toggle('is-active', i === index));
      slides.forEach((sl, i) => sl.classList.toggle('is-active', i === index));
      const numEl = section.querySelector('[data-monograph-current]');
      if (numEl) numEl.textContent = index + 1 < 10 ? `0${index + 1}` : String(index + 1);
      const captionEl = section.querySelector('[data-monograph-caption]');
      const activeChapter = chapters[index];
      if (captionEl && activeChapter && activeChapter.dataset.chapterCaption) {
        captionEl.textContent = activeChapter.dataset.chapterCaption;
      }
      const fill = section.querySelector('[data-monograph-progress]');
      if (fill) {
        fill.style.setProperty('--chapter-progress', String((index + 1) / total));
      }
    };

    const initSection = (section) => {
      const chapters = [...section.querySelectorAll('[data-monograph-chapter]')];
      if (!chapters.length) return;
      activate(section, 0);

      chapters.forEach((ch, idx) => {
        ch.addEventListener('click', () => activate(section, idx));
      });

      if (!('IntersectionObserver' in window)) return;
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const idx = chapters.indexOf(entry.target);
            if (idx !== -1) activate(section, idx);
          });
        },
        { rootMargin: '-32% 0px -42% 0px', threshold: 0.05 }
      );
      chapters.forEach((ch) => io.observe(ch));
    };

    const init = () => {
      document.querySelectorAll('[data-sticky-monograph]').forEach(initSection);
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Before/After Auto-Peek Cue */
  const BeforeAfterPeek = (() => {
    const init = () => {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (window.Shopify && window.Shopify.designMode) return;
      if (!('IntersectionObserver' in window)) return;

      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const slider = entry.target;
            io.unobserve(slider);
            if (slider.dataset.peeked) return;
            slider.dataset.peeked = '1';
            const section = slider.closest('.before-after');
            const readout = section ? section.querySelector('[data-before-after-pct]') : null;
            const set = (v) => {
              slider.style.setProperty('--position', String(v));
              if (readout) readout.textContent = `${Math.round(v)}%`;
            };
            slider.classList.add('is-peeking');
            window.setTimeout(() => set(62), 250);
            window.setTimeout(() => set(40), 780);
            window.setTimeout(() => {
              set(50);
              window.setTimeout(() => slider.classList.remove('is-peeking'), 450);
            }, 1280);
          });
        },
        { threshold: 0.45 }
      );
      document.querySelectorAll('[data-before-after]').forEach((el) => io.observe(el));
    };
    return { init };
  })();

  /* ------------------------------------------------------------------ Matrix Inline Dossier Expand */
  const MatrixDossier = (() => {
    const init = () => {
      document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-matrix-expand]');
        if (!toggle) return;
        const row = toggle.closest('[data-matrix-row]');
        const panel = row?.querySelector('[data-matrix-detail]');
        if (!panel) return;
        const isOpen = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!isOpen));
        row.classList.toggle('is-expanded', !isOpen);
        panel.hidden = isOpen;
      });
    };
    return { init };
  })();


  /* ------------------------------------------------------------------ Specimen Quick-View Modal */
  const QuickView = (() => {
    let activeProduct = null;
    let triggerEl = null;

    const formatMoney = (cents) => {
      const amount = (Number(cents || 0) / 100).toFixed(2);
      const fmt = window.theme?.moneyFormat || '${{amount}}';
      return fmt
        .replace(/\{\{\s*amount_no_decimals\s*\}\}/g, String(Math.round(Number(cents || 0) / 100)))
        .replace(/\{\{\s*amount_with_comma_separator\s*\}\}/g, amount.replace('.', ','))
        .replace(/\{\{\s*amount\s*\}\}/g, amount);
    };

    const stripHtml = (html) => {
      const tmp = document.createElement('div');
      tmp.innerHTML = html || '';
      return (tmp.textContent || tmp.innerText || '').trim().replace(/\s+/g, ' ');
    };

    const updateVariantUI = (dialog, variant) => {
      if (!variant) return;
      const priceEl = dialog.querySelector('[data-quick-view-price]');
      const addBtn = dialog.querySelector('[data-quick-view-add]');
      const addLabel = addBtn?.querySelector('.button__label');
      if (priceEl) priceEl.textContent = formatMoney(variant.price);
      if (addBtn) {
        addBtn.disabled = !variant.available;
        addBtn.dataset.variantId = String(variant.id);
      }
      if (addLabel) {
        addLabel.textContent = variant.available
          ? (strings.add_to_cart || 'Add to cart')
          : (strings.sold_out || 'Sold out');
      }
      const mediaEl = dialog.querySelector('[data-quick-view-media]');
      const imgSrc = variant.featured_image?.src || activeProduct?.featured_image;
      if (mediaEl && imgSrc) {
        const img = document.createElement('img');
        img.src = imgSrc;
        img.alt = activeProduct?.title || '';
        img.className = 'quick-view__img';
        mediaEl.replaceChildren(img);
      }
    };

    const open = async (url, trigger) => {
      const dialog = document.querySelector('[data-quick-view-dialog]');
      if (!dialog || !url) return;
      triggerEl = trigger || null;

      const cleanUrl = url.split('?')[0].replace(/\/$/, '');
      const errEl = dialog.querySelector('[data-quick-view-error]');
      if (errEl) {
        errEl.hidden = true;
        errEl.textContent = '';
      }

      try {
        const res = await fetch(`${cleanUrl}.js`, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error('Product fetch failed');
        const product = await res.json();
        activeProduct = product;

        const vendorEl = dialog.querySelector('[data-quick-view-vendor]');
        const titleEl = dialog.querySelector('[data-quick-view-title]');
        const descEl = dialog.querySelector('[data-quick-view-desc]');
        const linkEl = dialog.querySelector('[data-quick-view-link]');
        const selectWrap = dialog.querySelector('[data-quick-view-variant-wrap]');
        const selectEl = dialog.querySelector('[data-quick-view-select]');

        if (vendorEl) vendorEl.textContent = product.vendor || '';
        if (titleEl) titleEl.textContent = product.title || '';
        if (descEl) {
          const text = stripHtml(product.description);
          descEl.textContent = text.length > 180 ? `${text.slice(0, 177)}…` : text;
          descEl.hidden = !text;
        }
        if (linkEl) linkEl.href = product.url || cleanUrl;

        const variants = Array.isArray(product.variants) ? product.variants : [];
        const firstAvailable = variants.find((v) => v.available) || variants[0];

        if (selectEl && selectWrap) {
          const hasChoices = variants.length > 1;
          selectWrap.hidden = !hasChoices;
          selectEl.replaceChildren(
            ...variants.map((v) => {
              const opt = new Option(
                v.available ? `${v.title} — ${formatMoney(v.price)}` : `${v.title} (${strings.sold_out || 'Sold out'})`,
                String(v.id),
                false,
                firstAvailable && v.id === firstAvailable.id
              );
              opt.disabled = !v.available;
              return opt;
            })
          );
        }

        updateVariantUI(dialog, firstAvailable);

        if (!dialog.open) {
          dialog.showModal();
        }
      } catch (e) {
        window.location.href = cleanUrl;
      }
    };

    const close = (dialog) => {
      if (dialog?.open) dialog.close();
      if (triggerEl && typeof triggerEl.focus === 'function') triggerEl.focus();
    };

    const init = () => {
      document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-quick-view-url]');
        if (btn) {
          event.preventDefault();
          open(btn.dataset.quickViewUrl, btn);
          return;
        }
        const closeBtn = event.target.closest('[data-quick-view-close]');
        if (closeBtn) {
          close(closeBtn.closest('[data-quick-view-dialog]'));
          return;
        }
        const dialog = event.target.matches('[data-quick-view-dialog]') ? event.target : null;
        if (dialog && event.target === dialog) {
          close(dialog);
          return;
        }
        const addBtn = event.target.closest('[data-quick-view-add]');
        if (addBtn && !addBtn.disabled) {
          const dlg = addBtn.closest('[data-quick-view-dialog]');
          const variantId = Number(addBtn.dataset.variantId);
          if (!variantId) return;
          addBtn.disabled = true;
          Cart.add({ id: variantId, quantity: 1 })
            .then(() => {
              close(dlg);
              Panels.open('cart');
            })
            .catch((err) => {
              const errEl = dlg?.querySelector('[data-quick-view-error]');
              if (errEl) {
                errEl.textContent = err?.message || strings.error;
                errEl.hidden = false;
              }
            })
            .finally(() => {
              addBtn.disabled = false;
            });
        }
      });

      document.addEventListener('change', (event) => {
        const select = event.target.closest('[data-quick-view-select]');
        if (!select || !activeProduct) return;
        const dlg = select.closest('[data-quick-view-dialog]');
        const v = (activeProduct.variants || []).find((item) => String(item.id) === String(select.value));
        updateVariantUI(dlg, v);
      });
    };

    return { init };
  })();

  /* ------------------------------------------------------------------ Boot */
  const boot = () => {
    Panels.init();
    QuantityInput.init();
    ProductForm.init();
    VariantPicker.init();
    ProductGallery.init();
    RecipientForm.init();
    SellingPlans.init();
    HeaderMenu.init();
    CollectionSort.init();
    StickyAtc.init();
    PredictiveSearch.init();
    BeforeAfter.init();
    Hotspots.init();
    AddressForm.init();
    CollectionFilters.init();
    Recommendations.init();
    LocalizationForm.init();
    AutoplayVideo.init();
    Countdown.scan();
    CartUpsell.init();
    CartExtras.init();
    SmoothDetails.init();
    RoutineFilter.init();
    IngredientTabs.init();
    GoalMatcher.init();
    TextureLayering.init();
    EditorialReveal.init();
    FormulationMatrix.init();
    CollectionViewSwitcher.init();
    StickyVariantSync.init();
    HeaderScroll.init();
    KineticChoreography.init();
    ParallaxEngine.init();
    StickyMonograph.init();
    BeforeAfterPeek.init();
    MatrixDossier.init();
    QuickView.init();
    FreeShipping.update();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // Theme editor: sections are re-rendered in place, so re-scan the pieces that hold element references.
  document.addEventListener('shopify:section:load', () => {
    Panels.scan();
    StickyAtc.init();
    AddressForm.scan();
    RecipientForm.scan();
    SellingPlans.scan();
    CollectionFilters.sync();
    CollectionViewSwitcher.sync();
    Recommendations.scan();
    AutoplayVideo.scan();
    Countdown.scan();
    EditorialReveal.scan();
  });
})();
