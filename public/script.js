document.addEventListener('DOMContentLoaded', () => {

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // ========== 1. TEXT SPLIT ==========
    // Wraps every word in a <span class="word"> for the reveal animation while keeping
    // any inner markup (e.g. <span class="normal"> in the hero heading) intact.
    const splitWords = (node, state) => {
        [...node.childNodes].forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                const frag = document.createDocumentFragment();
                child.textContent.split(/(\s+)/).forEach(part => {
                    if (!part) return;
                    if (/^\s+$/.test(part)) {
                        frag.appendChild(document.createTextNode(' '));
                    } else {
                        const span = document.createElement('span');
                        span.className = 'word';
                        span.style.transitionDelay = `${state.i++ * 80}ms`;
                        span.textContent = part;
                        frag.appendChild(span);
                    }
                });
                child.replaceWith(frag);
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                splitWords(child, state);
            }
        });
    };
    document.querySelectorAll('.reveal-text').forEach(el => splitWords(el, { i: 0 }));

    // ========== 2. PRELOADER ==========
    // Hide as soon as the page has loaded (with a short minimum so it doesn't flash),
    // with a 3s safety cap in case some resource hangs. Skipped for reduced motion.
    const preloader = document.getElementById('preloader');
    const navbar = document.getElementById('navbar');
    const startTime = performance.now();
    let pageRevealed = false;

    const revealPage = () => {
        if (pageRevealed) return;
        pageRevealed = true;
        preloader.classList.add('hidden');
        navbar.classList.add('visible');
        // Trigger hero reveals
        document.querySelectorAll('#hero .reveal-text, #hero .reveal-fade, #hero .reveal-scale').forEach(el => {
            const delay = reduceMotion ? 0 : parseInt(el.dataset.delay || 0);
            setTimeout(() => el.classList.add('visible'), delay);
        });
        // Hero image subtle zoom
        const heroImg = document.querySelector('.hero-visual img');
        if (heroImg && !reduceMotion) setTimeout(() => heroImg.classList.add('zoomed'), 200);
    };

    if (reduceMotion) {
        revealPage();
    } else {
        const MIN_PRELOADER_MS = 600;
        const onLoad = () => setTimeout(revealPage, Math.max(0, MIN_PRELOADER_MS - (performance.now() - startTime)));
        if (document.readyState === 'complete') onLoad();
        else window.addEventListener('load', onLoad, { once: true });
        setTimeout(revealPage, 3000);
    }

    // ========== 3. SCROLL REVEALS ==========
    const reveals = document.querySelectorAll('.reveal-text, .reveal-fade, .reveal-scale');
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const delay = reduceMotion ? 0 : parseInt(entry.target.dataset.delay || 0);
                setTimeout(() => entry.target.classList.add('visible'), delay);
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });

    reveals.forEach(el => {
        if (!el.closest('#hero')) observer.observe(el);
    });

    // ========== 4. NAVBAR SCROLL ==========
    window.addEventListener('scroll', () => {
        navbar.classList.toggle('scrolled', window.scrollY > 40);
    }, { passive: true });

    // ========== 5. SCROLL PROGRESS ==========
    const progressFill = document.getElementById('progressFill');
    window.addEventListener('scroll', () => {
        const top = window.scrollY;
        const height = document.documentElement.scrollHeight - window.innerHeight;
        progressFill.style.width = height > 0 ? (top / height * 100) + '%' : '0%';
    }, { passive: true });

    // ========== 6. COUNTER ANIMATION ==========
    const counters = document.querySelectorAll('.counter[data-count]');
    const counterObs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                animate(entry.target);
                counterObs.unobserve(entry.target);
            }
        });
    }, { threshold: 0.5 });
    counters.forEach(el => counterObs.observe(el));

    function animate(el) {
        const target = parseInt(el.dataset.count);
        if (reduceMotion) { el.textContent = target; return; }
        const dur = 2000;
        const start = performance.now();
        (function tick(now) {
            const p = Math.min((now - start) / dur, 1);
            el.textContent = Math.round((1 - Math.pow(1 - p, 3)) * target);
            if (p < 1) requestAnimationFrame(tick);
        })(start);
    }

    // ========== 7. GROWTH BARS ==========
    const bars = document.querySelectorAll('.growth-fill');
    const barObs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.style.width = entry.target.dataset.width + '%';
                barObs.unobserve(entry.target);
            }
        });
    }, { threshold: 0.3 });
    bars.forEach(b => barObs.observe(b));

    // ========== 8. SMOOTH ANCHORS ==========
    const scrollBehavior = reduceMotion ? 'auto' : 'smooth';
    document.querySelectorAll('a[href^="#"]').forEach(link => {
        link.addEventListener('click', (e) => {
            const href = link.getAttribute('href');
            if (href === '#') { // logo link: back to top
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: scrollBehavior });
                return;
            }
            const t = document.querySelector(href);
            if (t) { e.preventDefault(); t.scrollIntoView({ behavior: scrollBehavior }); }
        });
    });

    // ========== 9. IMAGE FALLBACKS ==========
    // Replaces broken team photos with an initials placeholder.
    // (Done here instead of inline onerror="" because the Content-Security-Policy blocks inline handlers.)
    document.querySelectorAll('img[data-fallback]').forEach(img => {
        const applyFallback = () => {
            const initials = img.dataset.fallback;
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="100%" height="100%" fill="#e5e5e5"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="48" fill="#a3a3a3">${initials}</text></svg>`;
            img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
        };
        img.addEventListener('error', applyFallback, { once: true });
        // In case it already failed before this script ran
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) applyFallback();
    });

    // ========== 10. MODAL ==========
    const modal = document.getElementById('contactModal');
    const closeBtn = document.getElementById('closeModalBtn');
    let lastFocused = null;

    const getFocusable = () => [...modal.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )].filter(el => !el.disabled && el.tabIndex !== -1 && el.offsetParent !== null);

    const modalTitle = document.getElementById('contactModalTitle');
    const defaultModalTitle = modalTitle.textContent;

    const openModal = (title) => {
        // Same form serves "Request a Quote" and "Partner With Us"; the button decides the heading
        modalTitle.textContent = title || defaultModalTitle;
        lastFocused = document.activeElement;
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
        setTimeout(() => document.getElementById('name').focus(), 50);
    };

    const closeModal = () => {
        modal.classList.remove('active');
        document.body.style.overflow = '';
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
        setTimeout(() => {
            const s = document.getElementById('formStatus');
            s.className = 'form-status'; s.textContent = '';
            document.querySelectorAll('.error-msg').forEach(el => el.textContent = '');
        }, 300);
    };

    document.querySelectorAll('.open-modal-btn').forEach(b => b.addEventListener('click', e => { e.preventDefault(); openModal(b.dataset.modalTitle); }));
    closeBtn.addEventListener('click', closeModal);

    let isMouseDownOnOverlay = false;
    modal.addEventListener('mousedown', e => { isMouseDownOnOverlay = (e.target === modal); });
    modal.addEventListener('mouseup', e => {
        if (isMouseDownOnOverlay && e.target === modal) closeModal();
        isMouseDownOnOverlay = false;
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('active')) closeModal(); });

    // Keep Tab / Shift+Tab focus inside the open modal
    modal.addEventListener('keydown', e => {
        if (e.key !== 'Tab' || !modal.classList.contains('active')) return;
        const focusable = getFocusable();
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    // ========== 11. FORM VALIDATION & SUBMISSION ==========
    const form = document.getElementById('contactForm');
    const status = document.getElementById('formStatus');
    const submitBtn = document.getElementById('submitBtn');

    const validateForm = () => {
        let isValid = true;
        document.querySelectorAll('.error-msg').forEach(el => el.textContent = '');

        const name = document.getElementById('name');
        if (!name.value.trim()) { name.nextElementSibling.textContent = 'Name is required'; isValid = false; }

        const email = document.getElementById('email');
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!email.value.trim()) {
            email.nextElementSibling.textContent = 'Email is required'; isValid = false;
        } else if (!emailRegex.test(email.value.trim())) {
            email.nextElementSibling.textContent = 'Enter a valid email address'; isValid = false;
        }

        const phone = document.getElementById('phone');
        // Phone input sits inside .phone-input-group, so its error span is on the parent .field
        const phoneError = phone.closest('.field').querySelector('.error-msg');
        const phoneRegex = /^\+?[\d\s\-()]{7,20}$/;
        if (!phone.value.trim()) {
            phoneError.textContent = 'Phone is required'; isValid = false;
        } else if (!phoneRegex.test(phone.value.trim())) {
            phoneError.textContent = 'Enter a valid phone number'; isValid = false;
        }

        const subject = document.getElementById('subject');
        if (!subject.value.trim()) { subject.nextElementSibling.textContent = 'Subject is required'; isValid = false; }

        const message = document.getElementById('message');
        if (!message.value.trim()) { message.nextElementSibling.textContent = 'Message is required'; isValid = false; }

        return isValid;
    };

    // Toast Notification Function
    const showToast = (message, type = 'success') => {
        const container = document.getElementById('toastContainer');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;

        const icon = type === 'success' ? '<i class="fa-solid fa-circle-check" style="color:var(--gold);" aria-hidden="true"></i>' : '<i class="fa-solid fa-circle-exclamation" style="color:#dc2626;" aria-hidden="true"></i>';
        toast.innerHTML = icon;
        const text = document.createElement('span');
        text.textContent = message;
        toast.append(' ', text);

        container.appendChild(toast);

        // Trigger animation
        setTimeout(() => toast.classList.add('show'), 10);

        // Remove after 4 seconds
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        }, 4000);
    };

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (!validateForm()) {
            const firstError = [...form.querySelectorAll('.error-msg')].find(el => el.textContent);
            const field = firstError && firstError.closest('.field').querySelector('input, textarea');
            if (field) field.focus();
            return;
        }

        const orig = submitBtn.innerHTML;
        submitBtn.innerHTML = 'Sending... <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';
        submitBtn.disabled = true;
        status.className = 'form-status';
        status.textContent = '';

        try {
            const formData = new FormData(form);
            const jsonBody = {};
            formData.forEach((value, key) => jsonBody[key] = value);

            const r = await fetch(form.action, {
                method: 'POST',
                body: JSON.stringify(jsonBody),
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }
            });
            const result = await r.json();

            if (result.success) {
                showToast(result.message || "Thank you! Your message has been sent successfully.", "success");
                form.reset();
                closeModal(); // Close modal immediately on success
            } else {
                showToast(result.message || 'Something went wrong.', "error");
            }
        } catch (error) {
            showToast('Network error. Please try again later.', "error");
        } finally {
            submitBtn.innerHTML = orig;
            submitBtn.disabled = false;
        }
    });

    // ========== 12. CUSTOM SELECT FOR COUNTRY CODE ==========
    // Styled dropdown backed by the hidden native <select> (which is what gets submitted).
    // Works with mouse and keyboard: Enter/Space/Arrows to open, Arrows/Home/End to move,
    // Enter/Space to choose, Escape to close, Tab to leave.
    const customSelectWrapper = document.getElementById('customCountrySelect');
    if (customSelectWrapper) {
        const selectElement = customSelectWrapper.querySelector('select');

        const display = document.createElement('div');
        display.className = 'select-selected';
        display.tabIndex = 0;
        display.setAttribute('role', 'combobox');
        display.setAttribute('aria-haspopup', 'listbox');
        display.setAttribute('aria-expanded', 'false');
        display.setAttribute('aria-controls', 'countryCodeList');
        display.setAttribute('aria-label', 'Country code');
        const displayLabel = document.createElement('span');
        const chevron = document.createElement('i');
        chevron.className = 'fa-solid fa-chevron-down';
        chevron.setAttribute('aria-hidden', 'true');
        display.append(displayLabel, chevron);

        const list = document.createElement('div');
        list.className = 'select-items select-hide';
        list.id = 'countryCodeList';
        list.setAttribute('role', 'listbox');

        let activeIndex = selectElement.selectedIndex;
        const isOpen = () => !list.classList.contains('select-hide');

        const options = [...selectElement.options].map((opt, i) => {
            const item = document.createElement('div');
            item.id = `countryCodeOption${i}`;
            item.setAttribute('role', 'option');
            item.textContent = opt.textContent;
            item.addEventListener('mousedown', e => e.preventDefault()); // keep focus on the combobox
            item.addEventListener('click', () => { choose(i); closeList(); display.focus(); });
            list.appendChild(item);
            return item;
        });

        function highlight(i) {
            activeIndex = (i + options.length) % options.length;
            options.forEach((o, j) => o.classList.toggle('kb-active', j === activeIndex));
            display.setAttribute('aria-activedescendant', options[activeIndex].id);
            options[activeIndex].scrollIntoView({ block: 'nearest' });
        }

        function choose(i) {
            selectElement.selectedIndex = i;
            displayLabel.textContent = options[i].textContent;
            options.forEach((o, j) => {
                o.classList.toggle('same-as-selected', j === i);
                o.setAttribute('aria-selected', String(j === i));
            });
        }

        function openList() {
            list.classList.remove('select-hide');
            display.classList.add('select-arrow-active');
            display.setAttribute('aria-expanded', 'true');
            highlight(selectElement.selectedIndex);
        }

        function closeList() {
            list.classList.add('select-hide');
            display.classList.remove('select-arrow-active');
            display.setAttribute('aria-expanded', 'false');
            display.removeAttribute('aria-activedescendant');
            options.forEach(o => o.classList.remove('kb-active'));
        }

        customSelectWrapper.append(display, list);
        choose(selectElement.selectedIndex);

        display.addEventListener('click', e => {
            e.stopPropagation();
            isOpen() ? closeList() : openList();
        });

        display.addEventListener('keydown', e => {
            switch (e.key) {
                case 'ArrowDown':
                case 'ArrowUp':
                    e.preventDefault();
                    if (!isOpen()) openList();
                    else highlight(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
                    break;
                case 'Home':
                case 'End':
                    if (isOpen()) { e.preventDefault(); highlight(e.key === 'Home' ? 0 : options.length - 1); }
                    break;
                case 'Enter':
                case ' ':
                    e.preventDefault();
                    if (isOpen()) { choose(activeIndex); closeList(); }
                    else openList();
                    break;
                case 'Escape':
                    if (isOpen()) { e.preventDefault(); e.stopPropagation(); closeList(); } // don't also close the modal
                    break;
                case 'Tab':
                    if (isOpen()) closeList();
                    break;
            }
        });

        // Close when clicking outside
        document.addEventListener('click', e => { if (!customSelectWrapper.contains(e.target)) closeList(); });

        // Keep the custom display in sync after form.reset()
        form.addEventListener('reset', () => setTimeout(() => choose(selectElement.selectedIndex)));
    }
});
