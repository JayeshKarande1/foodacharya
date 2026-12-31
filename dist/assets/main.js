// Mobile menu toggle
const menuButton = document.querySelector('.mobile-toggle');
const menu = document.querySelector('#site-menu');
if (menuButton && menu) {
  menuButton.addEventListener('click', () => {
    const open = menu.classList.toggle('open');
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.textContent = open ? 'Close' : 'Menu';
  });
  menu.querySelectorAll('a').forEach((link) =>
    link.addEventListener('click', () => {
      menu.classList.remove('open');
      menuButton.setAttribute('aria-expanded', 'false');
      menuButton.textContent = 'Menu';
    })
  );
}

// Scroll reveal animation
const sections = document.querySelectorAll('main section:not(.hero):not(.subpage-hero)');
sections.forEach((section) => section.classList.add('reveal'));
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) =>
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          observer.unobserve(entry.target);
        }
      }),
    { threshold: 0.08 }
  );
  sections.forEach((section) => observer.observe(section));
} else {
  sections.forEach((section) => section.classList.add('in-view'));
}

// Accessible post-interaction validation (modern-web-guidance: validate-input-after-interaction)
const linkError = (el, shown) => {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
};

const announcer = document.createElement('div');
announcer.setAttribute('aria-live', 'polite');
announcer.classList.add('visually-hidden');
document.body.append(announcer);
let announceTimer;
let announcedField;

const spokenText = (node) => {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  copy
    .querySelectorAll('[role="img"][aria-label]')
    .forEach((n) => n.replaceWith(`${n.getAttribute('aria-label')}: `));
  return copy.textContent.replace(/\s+/g, ' ').trim();
};

const announceError = (el) => {
  const error = document.getElementById(el.dataset.error);
  if (!error) return;
  const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : '';
  clearTimeout(announceTimer);
  announcer.textContent = '';
  announcedField = el;
  announceTimer = setTimeout(() => {
    announcer.textContent = label + spokenText(error);
  }, 500);
};

const flagged = new WeakSet();
const announced = new WeakSet();
const supportsUserInvalid = CSS.supports('selector(:user-invalid)');

const syncAria = (el, announce = false) => {
  if (!el.matches?.('input, select, textarea')) return;
  const invalid = supportsUserInvalid
    ? el.matches(':user-invalid')
    : el.classList.contains('user-invalid-fallback');
  if (invalid) {
    if (announce && !announced.has(el)) {
      announceError(el);
      announced.add(el);
    }
    el.setAttribute('aria-invalid', 'true');
    linkError(el, true);
    flagged.add(el);
  } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
    el.setAttribute('aria-invalid', 'false');
    linkError(el, false);
    flagged.delete(el);
    announced.delete(el);
    if (announcedField === el) {
      clearTimeout(announceTimer);
      announcer.textContent = '';
    }
  }
};

document.querySelectorAll('input, select, textarea').forEach((el) => syncAria(el));
document.addEventListener('blur', (e) => syncAria(e.target, true), true);
document.addEventListener('input', (e) => {
  if (e.target.hasAttribute('aria-invalid')) syncAria(e.target);
});
document.addEventListener('change', (e) => syncAria(e.target, true), true);
document.addEventListener(
  'invalid',
  (e) => {
    announced.add(e.target);
    syncAria(e.target);
  },
  true
);

if (!supportsUserInvalid) {
  const dirtyState = new WeakMap();
  const updateFallback = (input) => {
    const isValid = input.validity.valid;
    input.classList.toggle('user-invalid-fallback', !isValid);
    input.classList.toggle('user-valid-fallback', isValid);
    syncAria(input, !isValid);
  };
  document.addEventListener(
    'blur',
    (e) => {
      const input = e.target;
      if (!input.checkValidity) return;
      const state = dirtyState.get(input) || { hasInteracted: false, hasBlurred: false };
      state.hasBlurred = true;
      dirtyState.set(input, state);
      if (state.hasInteracted) updateFallback(input);
    },
    true
  );
  document.addEventListener('input', (e) => {
    const input = e.target;
    if (!input.checkValidity) return;
    const state = dirtyState.get(input) || { hasInteracted: false, hasBlurred: false };
    state.hasInteracted = true;
    dirtyState.set(input, state);
    if (state.hasBlurred) updateFallback(input);
  });
}

// Shared form validation & multi-channel lead dispatch (WhatsApp + Email)
const validateAndBuildPayload = (form) => {
  if (!form.checkValidity()) {
    const invalidFields = form.querySelectorAll(':invalid');
    invalidFields.forEach((field) => {
      field.classList.add('user-invalid-fallback');
      syncAria(field);
    });
    if (invalidFields[0]) invalidFields[0].focus();
    return null;
  }
  const data = new FormData(form);
  const service = data.get('service');
  const lines = [
    `Hi FOODAACHARYA, I would like to enquire about ${service}:`,
    `• Name: ${(data.get('name') || '').trim()}`,
    `• Company / Business: ${(data.get('company') || '').trim()}`,
    `• Phone / WhatsApp: ${(data.get('phone') || '').trim()}`,
    `• Email: ${(data.get('email') || '').trim()}`,
    `• Target Customer Category: ${data.get('sector')}`,
    `• Service Required: ${service}`
  ];
  const notes = (data.get('notes') || '').trim();
  if (notes) lines.push(`• Details: ${notes}`);
  return { service, body: lines.join('\n') };
};

const dispatchLead = (form, channel) => {
  const payload = validateAndBuildPayload(form);
  if (!payload) return false;
  if (channel === 'email') {
    const subject = `FOODAACHARYA Enquiry: ${payload.service}`;
    window.location.href = `mailto:foodaacharya@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(payload.body)}`;
  } else {
    const waUrl = `https://wa.me/919892216853?text=${encodeURIComponent(payload.body)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }
  return true;
};

// Main "Request a Consultation" form
const inquiryForm = document.getElementById('inquiry-form');
const consultationEmailBtn = document.getElementById('consultation-email-btn');
if (inquiryForm) {
  inquiryForm.addEventListener('submit', (e) => {
    e.preventDefault();
    dispatchLead(inquiryForm, 'whatsapp');
  });
  if (consultationEmailBtn) {
    consultationEmailBtn.addEventListener('click', () => {
      dispatchLead(inquiryForm, 'email');
    });
  }
}

// Service-Specific Enquiry Dialog (<dialog>)
const serviceDialog = document.getElementById('service-enquiry-dialog');
const serviceForm = document.getElementById('service-inquiry-form');
const modalTitle = document.getElementById('service-dialog-title');
const modalServiceInput = document.getElementById('modal-service-name');
const modalEmailBtn = document.getElementById('modal-email-btn');

if (serviceDialog && serviceForm && modalTitle && modalServiceInput) {
  document.querySelectorAll('[data-service-enquiry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const serviceName = btn.getAttribute('data-service-enquiry');
      modalTitle.textContent = serviceName;
      serviceForm.reset();
      modalServiceInput.value = serviceName;
      serviceForm.querySelectorAll('input, select, textarea').forEach((el) => {
        el.classList.remove('user-invalid-fallback', 'user-valid-fallback');
        syncAria(el);
      });
      serviceDialog.showModal();
    });
  });

  serviceForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (dispatchLead(serviceForm, 'whatsapp')) {
      serviceDialog.close();
    }
  });

  if (modalEmailBtn) {
    modalEmailBtn.addEventListener('click', () => {
      if (dispatchLead(serviceForm, 'email')) {
        serviceDialog.close();
      }
    });
  }
}

// Fallback for light-dismiss (<dialog closedby="any">) in browsers without closedBy
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// FAQ Search Filter
const faqSearchForm = document.getElementById('faq-search-form');
const faqSearchInput = document.getElementById('faq-search-input');
const faqStatus = document.getElementById('faq-status');
const faqItems = Array.from(document.querySelectorAll('#faq .accordion details'));

const filterFAQs = (rawQuery) => {
  const query = (rawQuery || '').trim().toLowerCase();
  const matches = [];
  faqItems.forEach((item) => {
    const questionEl = item.querySelector('summary');
    const answerEl = item.querySelector('.faq-answer');
    const qText = questionEl ? questionEl.textContent.trim() : '';
    const aText = answerEl ? answerEl.textContent.trim() : '';
    const matched = !query || qText.toLowerCase().includes(query) || aText.toLowerCase().includes(query);
    item.hidden = !matched;
    if (matched) {
      if (query) item.open = true;
      matches.push({ question: qText, answer: aText });
    }
  });
  if (faqStatus) {
    faqStatus.textContent = query
      ? `Showing ${matches.length} of ${faqItems.length} answers matching "${rawQuery.trim()}".`
      : `Showing all ${faqItems.length} answers.`;
  }
  return matches;
};

if (faqSearchForm && faqSearchInput) {
  faqSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    filterFAQs(faqSearchInput.value);
  });
  faqSearchInput.addEventListener('input', () => {
    filterFAQs(faqSearchInput.value);
  });
}

// Social Media & Video Library
const SOCIAL_MEDIA_CONFIG = {
  facebookPageUrl: 'https://www.facebook.com/p/Foodaacharya-61595925380213/',
  aggregator: {
    provider: '',
    widgetId: '',
    sociableKitWidgetClass: 'sk-ww-facebook-videos'
  },
  extraVideos: []
};

const mediaGrid = document.getElementById('media-grid');
const mediaCountPill = document.getElementById('media-count-pill');
const mediaResourceCard = document.getElementById('media-resource-card');
const facebookPageLink = document.getElementById('facebook-page-link');
const aggregatorSlot = document.getElementById('social-aggregator-slot');
const videoDialog = document.getElementById('video-player-dialog');
const videoDialogTitle = document.getElementById('video-dialog-title');
const videoDialogPlatform = document.getElementById('video-dialog-platform');
const videoFrameHost = document.getElementById('video-frame-host');
const videoDialogExternal = document.getElementById('video-dialog-external');
const videoModalConsultBtn = document.getElementById('video-modal-consult-btn');

if (SOCIAL_MEDIA_CONFIG.facebookPageUrl && facebookPageLink) {
  facebookPageLink.href = SOCIAL_MEDIA_CONFIG.facebookPageUrl;
}

const buildFacebookEmbedUrl = (rawUrl, width = 300) => {
  if (!rawUrl) return '';
  return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(rawUrl)}&show_text=false&width=${width}&t=0`;
};

const initSocialAggregator = () => {
  if (!aggregatorSlot) return;
  const { provider, widgetId, sociableKitWidgetClass } = SOCIAL_MEDIA_CONFIG.aggregator;
  if (aggregatorSlot.children.length > 0) {
    aggregatorSlot.hidden = false;
    return;
  }
  if (!provider || !widgetId) return;

  if (provider === 'elfsight') {
    const box = document.createElement('div');
    box.className = `elfsight-app-${widgetId}`;
    box.setAttribute('data-elfsight-app-lazy', '');
    const script = document.createElement('script');
    script.src = 'https://static.elfsight.com/platform/platform.js';
    script.async = true;
    aggregatorSlot.append(box);
    document.body.append(script);
    aggregatorSlot.hidden = false;
  } else if (provider === 'sociablekit') {
    const box = document.createElement('div');
    box.className = sociableKitWidgetClass || 'sk-ww-facebook-videos';
    box.dataset.embedId = widgetId;
    const script = document.createElement('script');
    script.src = `https://widgets.sociablekit.com/${(sociableKitWidgetClass || 'sk-ww-facebook-videos').replace(/^sk-ww-/, '')}/widget.js`;
    script.defer = true;
    aggregatorSlot.append(box);
    document.body.append(script);
    aggregatorSlot.hidden = false;
  }
};
initSocialAggregator();

const renderExtraVideoCard = (item, idx) => {
  const aspect = item.aspect === 'portrait' ? 'portrait' : 'landscape';
  const topic = item.topic || 'Compliance Insight';

  const card = document.createElement('div');
  card.className = 'media-card';
  card.dataset.videoCard = 'true';

  const top = document.createElement('div');
  top.className = 'media-card-top';

  const facadeBtn = document.createElement('button');
  facadeBtn.type = 'button';
  facadeBtn.className = 'media video-facade';
  facadeBtn.dataset.playVideo = 'true';
  facadeBtn.dataset.videoAspect = aspect;
  facadeBtn.dataset.videoTopic = topic;
  facadeBtn.dataset.videoTitle = item.title;
  facadeBtn.dataset.videoUrl = item.url;
  facadeBtn.dataset.videoShareUrl = item.shareUrl || item.url;
  facadeBtn.setAttribute('aria-label', `Watch video: ${item.title}`);

  if (item.thumbnailUrl) {
    const img = document.createElement('img');
    img.src = item.thumbnailUrl;
    img.alt = item.title;
    img.width = item.width || 720;
    img.height = item.height || 1280;
    if (item.thumbnailPosition) img.style.objectPosition = item.thumbnailPosition;
    img.loading = 'lazy';
    img.decoding = 'async';
    facadeBtn.append(img);
  }

  const playBadge = document.createElement('span');
  playBadge.className = 'video-play-badge';
  playBadge.setAttribute('aria-hidden', 'true');
  playBadge.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>`;
  facadeBtn.append(playBadge);

  if (item.duration) {
    const dur = document.createElement('span');
    dur.className = 'video-duration-badge';
    dur.textContent = item.duration;
    facadeBtn.append(dur);
  }

  const header = document.createElement('div');
  header.className = 'media-card-header';
  const badge = document.createElement('span');
  badge.className = 'media-topic-badge';
  badge.textContent = topic;
  const heading = document.createElement('h3');
  heading.id = `media-video-extra-${idx + 1}`;
  heading.textContent = item.title;
  header.append(badge, heading);

  const desc = document.createElement('p');
  desc.className = 'media-card-desc';
  desc.textContent = item.summary || '';

  top.append(facadeBtn, header, desc);

  const footer = document.createElement('div');
  footer.className = 'media-card-footer';
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'button dark';
  playBtn.textContent = 'Watch Video';
  playBtn.dataset.playVideo = 'true';
  playBtn.dataset.videoAspect = aspect;
  playBtn.dataset.videoTopic = topic;
  playBtn.dataset.videoTitle = item.title;
  playBtn.dataset.videoUrl = item.url;
  playBtn.dataset.videoShareUrl = item.shareUrl || item.url;

  footer.append(playBtn);
  card.append(top, footer);
  return card;
};

if (mediaGrid && mediaResourceCard) {
  SOCIAL_MEDIA_CONFIG.extraVideos.forEach((item, idx) => {
    mediaGrid.insertBefore(renderExtraVideoCard(item, idx), mediaResourceCard);
  });

  const syncMediaGrid = () => {
    const videoCount = mediaGrid.querySelectorAll('.media-card[data-video-card="true"]').length;
    if (mediaCountPill) {
      mediaCountPill.textContent = `${videoCount} ${videoCount === 1 ? 'Reel' : 'Reels & Videos'}`;
    }
    mediaResourceCard.hidden = videoCount % 3 !== 2;
  };
  syncMediaGrid();
}

if (mediaGrid && videoDialog && videoFrameHost && videoDialogTitle && videoDialogPlatform && videoDialogExternal) {
  let activeVideoTitle = '';
  mediaGrid.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-play-video="true"]');
    if (!trigger) return;

    const aspect = trigger.dataset.videoAspect === 'portrait' ? 'portrait' : 'landscape';
    const topic = trigger.dataset.videoTopic || 'Compliance Reel';
    const title = trigger.dataset.videoTitle || 'FOODAACHARYA Video';
    const rawUrl = trigger.dataset.videoUrl || '';
    const shareUrl = trigger.dataset.videoShareUrl || rawUrl;

    activeVideoTitle = title;
    videoDialog.dataset.aspect = aspect;
    videoDialogPlatform.textContent = topic;
    videoDialogTitle.textContent = title;
    videoDialogExternal.href = shareUrl;
    videoDialogExternal.textContent = 'Open on Facebook ↗';

    videoFrameHost.replaceChildren();
    videoDialog.showModal();

    const embedWidth = Math.max(220, Math.round(videoFrameHost.clientWidth || 300));
    const iframe = document.createElement('iframe');
    iframe.src = buildFacebookEmbedUrl(rawUrl, embedWidth);
    iframe.title = `${title} — Video player`;
    iframe.allow = 'autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';

    videoFrameHost.replaceChildren(iframe);
  });

  if (videoModalConsultBtn && serviceDialog && serviceForm && modalTitle && modalServiceInput) {
    videoModalConsultBtn.addEventListener('click', () => {
      const topicService = activeVideoTitle || 'FSSAI Compliance Consultation';
      videoDialog.close();
      modalTitle.textContent = topicService;
      serviceForm.reset();
      modalServiceInput.value = topicService;
      serviceForm.querySelectorAll('input, select, textarea').forEach((el) => {
        el.classList.remove('user-invalid-fallback', 'user-valid-fallback');
        syncAria(el);
      });
      serviceDialog.showModal();
    });
  }

  videoDialog.addEventListener('close', () => {
    videoFrameHost.replaceChildren();
    videoDialog.returnValue = '';
  });
}

// WebMCP Imperative API tool registration (@mcp-b/global polyfill or native)
const initWebMCPTools = async () => {
  const modelContext = navigator.modelContext || document.modelContext;
  if (!modelContext || typeof modelContext.registerTool !== 'function') return;

  const register = (tool) => {
    if (navigator.modelContext && typeof navigator.modelContext.registerTool === 'function') {
      return navigator.modelContext.registerTool(tool);
    }
    return modelContext.registerTool(tool);
  };

  try {
    if (faqItems.length > 0) {
      await register({
        name: 'searchFAQ',
        description: 'Search FOODAACHARYA food safety, FSSAI Schedule 4, HACCP, ISO 22000, and FOSTAC frequently asked questions.',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Keywords to search in FOODAACHARYA FAQs (e.g., "Schedule 4", "Marathi", "ISO 22000", "layout").'
            }
          },
          required: ['query']
        },
        async execute(args) {
          const query = typeof args?.query === 'string' ? args.query : '';
          if (faqSearchInput) faqSearchInput.value = query;
          const matches = filterFAQs(query);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ query, totalMatches: matches.length, matches }, null, 2)
              }
            ]
          };
        }
      });
    }

    if (inquiryForm) {
      await register({
        name: 'submitQuestion',
        description: 'Pre-fill a FOODAACHARYA food safety consultation or question in the enquiry form and prepare a WhatsApp or email dispatch summary.',
        inputSchema: {
          type: 'object',
          properties: {
            question: {
              type: 'string',
              description: 'Your food safety question, facility location, or compliance requirement.'
            },
            name: {
              type: 'string',
              description: 'Full name of the contact person.'
            },
            company: {
              type: 'string',
              description: 'Company or food business name.'
            },
            phone: {
              type: 'string',
              description: '10-digit Indian phone or WhatsApp number.'
            },
            email: {
              type: 'string',
              description: 'Work email address.'
            },
            service: {
              type: 'string',
              description: 'Requested service (e.g., "FSSAI Schedule 4 audit preparation", "FOSTAC training", "GAP assessment").'
            }
          },
          required: ['question']
        },
        async execute(args) {
          const fields = {
            name: args?.name || '',
            company: args?.company || '',
            phone: args?.phone || '',
            email: args?.email || '',
            notes: args?.question || ''
          };
          const setVal = (selector, val) => {
            const el = inquiryForm.querySelector(selector);
            if (el && val) {
              el.value = val;
              syncAria(el);
            }
          };
          setVal('[name="name"]', fields.name);
          setVal('[name="company"]', fields.company);
          setVal('[name="phone"]', fields.phone);
          setVal('[name="email"]', fields.email);
          setVal('[name="notes"]', fields.notes);

          const serviceSelect = inquiryForm.querySelector('[name="service"]');
          if (serviceSelect && args?.service) {
            const target = args.service.toLowerCase();
            const matchOpt = Array.from(serviceSelect.options).find(
              (opt) => opt.value.toLowerCase().includes(target) || opt.textContent.toLowerCase().includes(target)
            );
            if (matchOpt) serviceSelect.value = matchOpt.value;
          }

          inquiryForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const summary = [
            'Enquiry staged in FOODAACHARYA consultation form.',
            `Service: ${serviceSelect?.value || args?.service || 'Not selected yet'}`,
            `Question/Notes: ${fields.notes}`,
            'Direct channels: WhatsApp +91 98922 16853 or email foodaacharya@gmail.com'
          ].join('\n');

          return {
            content: [{ type: 'text', text: summary }]
          };
        }
      });
    }

    const serviceCards = document.querySelectorAll('#services .service-card');
    if (serviceCards.length > 0) {
      await register({
        name: 'listServices',
        description: 'List all food safety, auditing, and training services offered by FOODAACHARYA.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        async execute() {
          const services = Array.from(serviceCards).map((card) => ({
            title: card.querySelector('h3')?.textContent?.trim() || '',
            description: card.querySelector('p')?.textContent?.trim() || ''
          }));
          return {
            content: [{ type: 'text', text: JSON.stringify({ services }, null, 2) }]
          };
        }
      });
    }

    const comparisonRows = document.querySelectorAll('.comparison-table tbody tr');
    if (comparisonRows.length > 0) {
      await register({
        name: 'getComplianceComparison',
        description: 'Get the comparison table of FSSAI Schedule 4, FDA visit readiness, HACCP, ISO 22000, and FOSTAC training.',
        inputSchema: {
          type: 'object',
          properties: {}
        },
        async execute() {
          const headers = Array.from(document.querySelectorAll('.comparison-table thead th')).map((th) =>
            th.textContent.trim()
          );
          const rows = Array.from(comparisonRows).map((tr) => {
            const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) => cell.textContent.trim());
            const entry = {};
            headers.forEach((h, i) => {
              entry[h || `col_${i}`] = cells[i] || '';
            });
            return entry;
          });
          return {
            content: [{ type: 'text', text: JSON.stringify({ rows }, null, 2) }]
          };
        }
      });
    }
  } catch (err) {
    console.warn('WebMCP tool registration skipped:', err);
  }
};

initWebMCPTools();

// Only advertise publicly listed packs, even when the visitor owns a retired pack.
async function featurePacks(section) {
  const response = await fetch('/api/packs', { credentials: 'omit' });
  if (!response.ok) return;
  const { packs, checkout } = await response.json();
  if (!packs.length) return;

  if (!checkout || !packs.some(pack => pack.priceInr > 0)) {
    section.querySelector('.lead').textContent = 'Preview our upcoming packs. Each purchase will include lifetime access.';
  }
  const shelf = section.querySelector('.packs-shelf');
  for (const pack of packs.slice(0, 4)) {
    const card = document.createElement('a');
    card.className = 'featured-pack';
    card.href = '/portal?pack=' + encodeURIComponent(pack.id);
    const art = document.createElement('div');
    art.className = 'pack-art';
    const cover = packCover(pack);
    art.dataset.pack = pack.id;
    art.append(cover);

    const title = document.createElement('h3');
    title.textContent = pack.title;
    const text = document.createElement('p');
    text.textContent = pack.description;
    const action = document.createElement('div');
    action.className = 'pack-link';
    const price = document.createElement('strong');
    price.textContent = pack.priceInr ? '₹' + pack.priceInr.toLocaleString('en-IN') : 'Coming soon';
    action.append(price, 'View pack →');
    card.append(art, title, text, action);
    shelf.append(card);
  }
  section.hidden = false;
  document.querySelector('.resource-links a').href = '#featured-packs';
}

const featured = document.getElementById('featured-packs');
if (featured) featurePacks(featured).catch(() => {
  // The hero's direct portal link remains available if the catalog is offline.
});
