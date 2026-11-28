(function () {
        var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        /* ---------- Dennis-style intro (homepage only) ---------- */
        /* Black curtain, one greeting at a time in the centre, then it
           lifts to reveal the site. Same words as Dennis's site, plus
           Welcome and Hi at the start. Click anywhere to skip. */
        var intro = document.getElementById('vpIntro');
        if (intro) {
          var introWord = document.getElementById('vpIntroWord');
          var introWords = ['Welcome', 'Hi', 'Hello', 'Bonjour', 'स्वागत हे', 'Ciao', 'Olá', 'おい', 'Hallå', 'Guten tag', 'Hallo'];
          var introDone = false;
          document.body.classList.add('vp-intro-lock');
          function finishIntro() {
            if (introDone) return;
            introDone = true;
            document.body.classList.remove('vp-intro-lock');
            intro.classList.add('lift');
            setTimeout(function () { if (intro.parentNode) intro.parentNode.removeChild(intro); }, 900);
          }
          if (reduceMotion) { finishIntro(); }
          else {
            var wi = 0;
            var introTimer = setInterval(function () {
              wi++;
              if (wi >= introWords.length) { clearInterval(introTimer); finishIntro(); return; }
              var box = intro.querySelector('.vp-intro-words');
              box.classList.add('swap');
              setTimeout(function () {
                introWord.textContent = introWords[wi];
                box.classList.remove('swap');
              }, 160);
            }, 200);
            intro.addEventListener('click', function () { clearInterval(introTimer); finishIntro(); });
          }
        }

        /* ---------- Adham-style wipe hero (homepage only) ---------- */
        var wipe = document.getElementById('wipe');
        if (wipe && document.getElementById('heroSec') && document.getElementById('sideSolver')
            && document.getElementById('sideBuilder') && document.getElementById('photoLayer')) {
        var hero = document.getElementById('heroSec');
        var sideL = document.getElementById('sideSolver');
        var sideR = document.getElementById('sideBuilder');
        var photo = document.getElementById('photoLayer');

        /* ---------- Adham-style wipe ---------- */
        /* Two registered portraits stacked: photo underneath, artwork
           on top. Mouse x over the hero gives p (0 = far left, 1 = far
           right, 0.5 = centre/rest). Top layer shows (1-p) of its width,
           so far left = 100% artwork, far right = 100% photo, centre =
           exact 50/50 split. Headings cross-fade the same way: the side
           the mouse is on stays full, the opposite fades to 0 at the
           far edge. The wipe eases toward its target (.5s CSS transition).
           Mouseleave resets to the 50/50 resting state. */
        var lastTap = 0;
        var sideLock = null;
        function setSplit(p) {
          p = Math.max(0, Math.min(1, p));
          wipe.style.clipPath = 'inset(0 ' + (p * 100) + '% 0 0)';
          sideL.style.opacity = p <= 0.5 ? 1 : 1 - (p - 0.5) / 0.5 * 0.65;
            sideR.style.opacity = p >= 0.5 ? 1 : 0.35 + (p / 0.5) * 0.65;
          /* The portraits never move: both layers stay perfectly
             registered, only the wipe edge (clip-path) moves, so the
             two backgrounds can never merge or show side by side. */
        }
        setSplit(0.5);
        /* The wipe is driven by the mouse anywhere across the full
           window width, not only inside the hero box — so moving to
           the far left / far right edges of the screen still works.
           p is measured against the hero's own box and clamped 0-1.
           When the mouse is above / below the hero (e.g. over the
           header), it returns to the 50/50 resting state. */
        window.addEventListener('pointermove', function (e) {
          if (e.pointerType === 'touch') return;
          if (sideLock !== null) return;
          if (Date.now() - lastTap < 1500) return;
          var r = hero.getBoundingClientRect();
          if (e.clientY < r.top || e.clientY > r.bottom) { setSplit(0.5); return; }
          setSplit((e.clientX - r.left) / r.width);
        });
        /* Hovering a side heading shows that side FULL in the centre
           portrait — left = 100% artwork, right = 100% photo. Before,
           the split was only proportional to mouse x, so the full
           image only appeared when the mouse reached the far edge
           white space; hovering the heading itself gave only ~80%. */
        sideL.addEventListener('mouseenter', function () { sideLock = 0; setSplit(0); });
        sideR.addEventListener('mouseenter', function () { sideLock = 1; setSplit(1); });
        sideL.addEventListener('mouseleave', function () { sideLock = null; setSplit(0.5); });
        sideR.addEventListener('mouseleave', function () { sideLock = null; setSplit(0.5); });
        document.addEventListener('mouseleave', function () {
          setSplit(0.5);
        });
        /* Touch and click: tapping a side shows that side fully. */
        sideL.addEventListener('click', function () { lastTap = Date.now(); setSplit(0); });
        sideR.addEventListener('click', function () { lastTap = Date.now(); setSplit(1); });
        }

        /* ---------- Work cards: Adham-style collapsed cards ---------- */
        /* Adham's work cards show only a preview, title, subtitle and a
           chevron; the detail opens on click. Build that from the full
           cards: subtitle + chevron on top, problem/solution/benefit and
           the how-it-works panel wrapped in a hidden .detail. */
        var cardSubs = ['AI system', 'Roadmap', 'Reporting tool', 'Inventory system', 'Accounting', 'Feedback analytics', 'Online store', 'Data automation'];
        document.querySelectorAll('.card').forEach(function (card, i) {
          var meta = card.querySelector('.card-meta');
          var top = card.querySelector('.card-top');
          var sub = document.createElement('p');
          sub.className = 'card-sub';
          sub.textContent = cardSubs[i] || '';
          var chev = document.createElement('span');
          chev.className = 'card-chev';
          chev.setAttribute('aria-hidden', 'true');
          chev.textContent = '\u203a';
          top.appendChild(chev);
          var detail = document.createElement('div');
          detail.className = 'detail';
          Array.from(meta.children).forEach(function (child) {
            if (child !== top) detail.appendChild(child);
          });
          meta.appendChild(sub);
          meta.appendChild(detail);
          card.classList.add('collapsed');
          top.setAttribute('role', 'button');
          top.setAttribute('tabindex', '0');
          top.setAttribute('aria-expanded', 'false');
          var toggleCard = function () {
            var open = card.classList.toggle('open');
            card.classList.toggle('collapsed', !open);
            top.setAttribute('aria-expanded', open ? 'true' : 'false');
          };
          top.addEventListener('click', toggleCard);
          top.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCard(); }
          });
        });

        /* ---------- "See how it works" panels ---------- */
        /* Technical details exist on the page only inside these
           panels, which stay hidden until the visitor opens one. */
        var toggles = document.querySelectorAll('.how-btn');
        toggles.forEach(function (btn) {
          btn.addEventListener('click', function () {
            var panel = btn.parentElement.querySelector('.how-panel');
            var open = panel.classList.toggle('open');
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            btn.firstChild.textContent = open ? 'Hide how it works ' : 'See how it works ';
          });
        });

        /* ---------- Reveal on scroll ---------- */
        var revealEls = document.querySelectorAll('.reveal');
        if (reduceMotion || !('IntersectionObserver' in window)) {
          for (var j = 0; j < revealEls.length; j++) revealEls[j].classList.add('in');
        } else {
          var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (en) {
              if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
            });
          }, { threshold: 0.12 });
          revealEls.forEach(function (el) { io.observe(el); });
        }


        /* ---------- Work carousel: show 3, scroll right for the rest ---------- */
        var strip = document.querySelector('.cards');
        var prevBtn = document.getElementById('workPrev');
        var nextBtn = document.getElementById('workNext');
        if (strip && prevBtn && nextBtn) {
          var GAP = 30;
          function cardStep() {
            var card = strip.querySelector('.card');
            return card ? card.getBoundingClientRect().width + GAP : 400;
          }
          function updateArrows() {
            prevBtn.disabled = strip.scrollLeft <= 4;
            nextBtn.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 4;
          }
          nextBtn.addEventListener('click', function () {
            strip.scrollBy({ left: cardStep(), behavior: reduceMotion ? 'auto' : 'smooth' });
          });
          prevBtn.addEventListener('click', function () {
            strip.scrollBy({ left: -cardStep(), behavior: reduceMotion ? 'auto' : 'smooth' });
          });
          strip.addEventListener('scroll', updateArrows, { passive: true });
          window.addEventListener('resize', updateArrows);
          /* Drag to scroll with the mouse; a real drag must not toggle a card open. */
          var downX = 0, startLeft = 0, dragging = false;
          strip.addEventListener('pointerdown', function (e) {
            if (e.pointerType !== 'mouse') return;
            downX = e.clientX; startLeft = strip.scrollLeft; dragging = false;
          });
          strip.addEventListener('pointermove', function (e) {
            if (downX === 0) return;
            var dx = e.clientX - downX;
            if (Math.abs(dx) > 6) { dragging = true; strip.scrollLeft = startLeft - dx; }
          });
          ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
            strip.addEventListener(ev, function () { downX = 0; });
          });
          strip.addEventListener('click', function (e) {
            if (dragging) { e.preventDefault(); e.stopPropagation(); dragging = false; }
          }, true);
          updateArrows();
        }

        /* ---------- Mobile menu ---------- */
        var menuBtn = document.getElementById('menuBtn');
        var siteHeader = document.querySelector('header.site');
        if (menuBtn && siteHeader) {
          menuBtn.addEventListener('click', function () {
            var open = siteHeader.classList.toggle('nav-open');
            menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
          });
          siteHeader.querySelectorAll('nav.main a').forEach(function (a) {
            a.addEventListener('click', function () {
              siteHeader.classList.remove('nav-open');
              menuBtn.setAttribute('aria-expanded', 'false');
            });
          });
        }
        var toTopBtn = document.getElementById('toTop');
        if (toTopBtn) toTopBtn.addEventListener('click', function () {
          window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
        });
        var yearEl = document.getElementById('year');
        if (yearEl) yearEl.textContent = new Date().getFullYear();

        /* ---------- Vedant's AI assistant — Zendesk-style chat (homepage) ---------- */
        /* Bottom-left launcher + panel. Rule-based answers, scoped strictly
           to Vedant and his work (projects, experience, services, books,
           contact). Anything else gets the scope guard, never a made-up
           answer and never a general-knowledge reply. */
        var chat = document.getElementById('vpChat');
        if (chat) {
          var launcher = document.getElementById('vpLauncher');
          var panel = document.getElementById('vpPanel');
          var chatBody = document.getElementById('vpBody');
          var chatForm = document.getElementById('vpForm');
          var chatInput = document.getElementById('vpInput');
          var chatClose = document.getElementById('vpClose');
          var teaser = document.getElementById('vpTeaser');
          var teaserX = document.getElementById('vpTeaserX');
          var chipsBox = document.getElementById('vpChips');
          var finePointer = window.matchMedia('(pointer:fine)').matches;

          /* Specific projects first, general "what did he build" after. */
          var ANSWERS = [
            { re: /roadmap|43 project/, text: 'The customer-service AI roadmap is a plan of 43 practical AI projects, ordered by value and risk — quick wins first, sensitive work later — so a business can adopt AI step by step instead of guessing.' },
            { re: /reportflow|report/, text: 'ReportFlow connects to a spreadsheet, prepares the report on schedule and emails it automatically — daily, weekly or monthly. No more manual report-making.' },
            { re: /inventory|purchase|stock/, text: 'The inventory and purchase system keeps products, stock, suppliers, purchases and Purchase Orders in one place, so the business always knows what is in stock and what is on order.' },
            { re: /tally|account/, text: 'The accounting connection links desktop Tally with a cloud platform, so figures stay in sync while the team keeps using the Tally they already know.' },
            { re: /feedback|278|record|customer record/, text: 'He studied 278,000+ customer-service records, found the problems customers kept repeating, and ranked what to fix first — with real customer quotes as evidence.' },
            { re: /vunoti|store|shop|cloth/, text: 'Vunoti is an online store where he improved how customers choose matching clothing sets, sizes and prices, so choosing the right product is simple.' },
            { re: /data automation|connect.*system|sync/, text: 'Business data automation connects customer-service, sales, shipping and reporting tools, so information is entered once and stays updated everywhere.' },
            { re: /support system|support assist|chatbot|assistant/, text: 'The AI customer support system understands customer questions, finds the right information from approved business content, completes approved tasks, and hands difficult cases to a person.' },
            { re: /built|build|project|work|portfolio|system/, text: 'He has built 8 systems: an AI customer support system, a 43-project AI roadmap, ReportFlow for automatic reports, an inventory & purchase system, a Tally accounting connection, feedback analysis over 278,000+ records, the Vunoti online store, and business data automation. Open any card under "Some of my latest work" to see how each one works.' },
            { re: /experience|years|background|who is|about vedant|about him|career|job/, text: 'Vedant has 4+ years at Group Bayport in Ahmedabad, leading cross-functional project delivery and managing reporting and operations teams. His background is B.Com with operations and analytics.' },
            { re: /service|offer|what.*do|what can/, text: 'He offers AI chatbots and support automation, reporting automation, inventory systems, accounting connections, online stores and business data automation — see the Services page for all 20.' },
            { re: /book|author|writ/, text: 'He has written 6 technical books on AI, covering AI failure analysis, integration engineering and related topics.' },
            { re: /contact|email|hire|talk|reach|call/, text: 'Email him at pvedant881@gmail.com — he replies himself. You can also find him on LinkedIn: www.linkedin.com/in/vedant-pandya10' },
            { re: /price|cost|charge|fee|rate/, text: 'He quotes after understanding the problem, because every business is different. Email him the problem first and he will take it from there.' },
            { re: /who are you|what are you|your name/, text: 'I am a demo assistant on Vedant\u2019s site. I only answer questions about Vedant and his work — his projects, experience, services and books.' },
            { re: /^(hi|hello|hey|namaste)\b/, text: 'Hi! Ask me what Vedant has built, how much experience he has, or how to contact him.' }
          ];
          var SCOPE_GUARD = 'I only answer questions about Vedant and his work — his projects, experience, services, books, or how to contact him. Try one of the suggestions below.';
          function answerFor(q) {
            var s = q.toLowerCase();
            for (var i = 0; i < ANSWERS.length; i++) {
              if (ANSWERS[i].re.test(s)) return ANSWERS[i].text;
            }
            return SCOPE_GUARD;
          }
          function scrollChat() { chatBody.scrollTop = chatBody.scrollHeight; }
          /* Bot replies render as safe HTML: escape first, then turn
             **bold** into <strong> and make emails + links clickable.
             Groq returns **email** / **handle** in markdown, and the old
             textContent render showed the asterisks literally with no
             clickable link — that was the broken URL in the screenshot. */
          function renderBotText(text) {
            var s = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            /* Single pass, so a link is never re-processed and nested:
               full URL / www. URL -> clickable link shown as
               www.linkedin.com/in/vedant-pandya10 (no https:// in the
               text), email -> mailto link, bare handle -> profile link. */
            return s.replace(/(https?:\/\/[^\s<]+)|(www\.[^\s<]+)|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})|(vedant-pandya10)/g, function (m, url, www, email, handle) {
              if (url || www) {
                /* Strip trailing sentence punctuation (e.g. the full stop
                   after ".../vedant-pandya10.") out of the href — it was
                   being included in the link and breaking it. */
                var raw = url || www;
                var clean = raw.replace(/[.,;:!?\)\]]+$/, '');
                var trail = raw.slice(clean.length);
                var href = url ? clean : 'https://' + clean;
                var label = clean.replace(/^https?:\/\//, '');
                return '<a href="' + href + '" target="_blank" rel="noopener">' + label + '</a>' + trail;
              }
              if (email) return '<a href="mailto:' + email + '">' + email + '</a>';
              return '<a href="https://www.linkedin.com/in/vedant-pandya10" target="_blank" rel="noopener">www.linkedin.com/in/vedant-pandya10</a>';
            });
          }
          function addMsg(who, text) {
            var d = document.createElement('div');
            d.className = 'vp-msg ' + who;
            if (who === 'bot') { d.innerHTML = renderBotText(text); } else { d.textContent = text; }
            chatBody.appendChild(d);
            scrollChat();
          }
          /* Groq AI runs through our own /api/chat serverless function,
             so the API key never appears in this file — GitHub push
             protection refuses any commit containing the key. The key
             lives in Vercel as the GROQ_API_KEY environment variable.
             If the call fails for any reason (offline, rate limit),
             the ready answers below take over. */
          var CHAT_API_URL = '/api/chat';
          var chatHistory = [];
          function askGroq(userText, onDone) {
            var ctrl = null;
            var timer = null;
            try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
            if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 20000);
            var messages = chatHistory.slice(-6).concat([{ role: 'user', content: userText }]);
            fetch(CHAT_API_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ messages: messages }),
              signal: ctrl ? ctrl.signal : undefined
            }).then(function (r) {
              if (timer) clearTimeout(timer);
              if (!r.ok) throw new Error('chat ' + r.status);
              return r.json();
            }).then(function (d) {
              var c = d && d.reply;
              onDone(c && c.trim() ? c.trim() : null);
            }).catch(function () {
              if (timer) clearTimeout(timer);
              onDone(null);
            });
          }
          function ask(q) {
            var t = (q || '').trim();
            if (!t) return;
            addMsg('me', t);
            var typing = document.createElement('div');
            typing.className = 'vp-typing';
            typing.setAttribute('aria-hidden', 'true');
            typing.innerHTML = '<i></i><i></i><i></i>';
            chatBody.appendChild(typing);
            scrollChat();
            askGroq(t, function (groqText) {
              if (typing.parentNode) typing.parentNode.removeChild(typing);
              var reply = groqText || answerFor(t);
              addMsg('bot', reply);
              chatHistory.push({ role: 'user', content: t }, { role: 'assistant', content: reply });
            });
          }
          function openChat() {
            chat.classList.add('open');
            panel.setAttribute('aria-hidden', 'false');
            launcher.setAttribute('aria-expanded', 'true');
            hideTeaser(true);
            if (finePointer) chatInput.focus();
          }
          function closeChat() {
            chat.classList.remove('open');
            panel.setAttribute('aria-hidden', 'true');
            launcher.setAttribute('aria-expanded', 'false');
            launcher.focus();
          }
          function hideTeaser(remember) {
            if (!teaser) return;
            teaser.classList.add('hide');
            if (remember) { try { sessionStorage.setItem('vpTeaserSeen', '1'); } catch (e) {} }
          }
          launcher.addEventListener('click', function () {
            if (chat.classList.contains('open')) closeChat(); else openChat();
          });
          chatClose.addEventListener('click', closeChat);
          document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && chat.classList.contains('open')) closeChat();
          });
          chatForm.addEventListener('submit', function (e) {
            e.preventDefault();
            ask(chatInput.value);
            chatInput.value = '';
            chatInput.focus();
          });
          var SUGGESTIONS = ['What has he built?', 'How much experience?', 'Can AI help my business?', 'How do I contact him?'];
          SUGGESTIONS.forEach(function (s) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vp-chip';
            b.textContent = s;
            b.addEventListener('click', function () { ask(s); });
            chipsBox.appendChild(b);
          });
          addMsg('bot', 'Hi, I\u2019m Vedant\u2019s AI assistant. Ask me what he has built, how much experience he has, or how to contact him.');
          /* Catchy teaser pop: springs in a few seconds after load, once per session. */
          if (teaser) {
            var seen = false;
            try { seen = !!sessionStorage.getItem('vpTeaserSeen'); } catch (e) {}
            if (!seen) {
              setTimeout(function () {
                if (!chat.classList.contains('open')) teaser.classList.add('show');
              }, reduceMotion ? 200 : 2600);
            }
            teaserX.addEventListener('click', function () { hideTeaser(true); });
            teaser.addEventListener('click', function (e) {
              if (e.target === teaserX) return;
              openChat();
            });
          }
        }
      })();