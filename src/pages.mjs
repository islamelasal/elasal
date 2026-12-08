// Page bodies for the public site. Rendered into the repository root by scripts/build-pages.mjs.
import {COACH, NAME, MESSAGES, PHONE, BRANCHES, MAX_SESSIONS, CREDENTIALS, SINCE, ORIGIN, BASE_PATH, wa, tel, money, cheapest, packagesIn, validityLabel, sessionsLabel} from './site-data.mjs';
import {page, icon, sectionHead, pricing, branches, scheduleNote, bookingForm, faq, ticker, ctaBand, waButton, gymGraph, offerGraph} from './templates.mjs';
import {POSTS, GALLERY, SETTINGS, CATEGORIES, GALLERY_CATEGORIES} from './content.mjs';
import {postArticle, postTicker, topicIndex, galleryFigure, filterBar} from '../content-format.js';

const published = items => items.filter(item => item.published !== false);
const blogGraph = posts => ({
  '@context': 'https://schema.org',
  '@type': 'Blog',
  name: `مواضيع ونصائح | ${NAME}`,
  url: ORIGIN + 'topics.html',
  inLanguage: 'ar',
  publisher: {'@type': 'SportsOrganization', name: NAME, url: ORIGIN},
  blogPost: posts.map(post => ({
    '@type': 'BlogPosting', headline: post.title, description: post.summary, url: ORIGIN + 'topics.html#' + post.slug,
    ...(post.image ? {image: ORIGIN + post.image} : {}), author: {'@type': 'Person', name: 'محمد العسال'}
  }))
});

const groupFrom = cheapest('group');
const privateFrom = cheapest('private');
const fromGroup = `${money(groupFrom.price)} ج.م`;
const fromPrivate = `${money(privateFrom.price)} ج.م`;
const longest = packagesIn('group').at(-1);

const FAQ_COMMON = [
  ['هل لازم يكون عندي خبرة أو لياقة قبل ما أبدأ؟',
    'لا. التدريب مناسب للمبتدئين تمامًا. بنبدأ بالوقفة وحركة الرجلين واللكمات الأساسية خطوة بخطوة، واللياقة بتتبني مع التمرين.'],
  ['هل فيه احتكاك أو نزال (سبارينج)؟',
    'الاحتكاك مش إجباري. البداية بتكون على الباد والكيس، والسبارينج بيكون متحكم فيه وبالتدريج لما تتقن الأساسيات والدفاع وتكون جاهز.'],
  ['إيه الفرق بين التدريب الفردي والجماعي؟',
    `الفردي (برايفت) حصص خاصة مع الكابتن وخطة على مقاس هدفك ويبدأ من ${fromPrivate} لـ ${sessionsLabel(privateFrom.sessions)}. الجماعي حصص مع مجموعة بطاقة وحماس أعلى وسعر أوفر للحصة ويبدأ من ${fromGroup} شهريًا لـ ${sessionsLabel(groupFrom.sessions)}.`],
  ['الباقة صلاحيتها قد إيه؟',
    `كل باقة ليها عدد حصص ومدة صلاحية: مثلًا باقة الجروب الشهرية ${sessionsLabel(groupFrom.sessions)} خلال ${validityLabel(groupFrom.days)}، وباقة السنة ${sessionsLabel(longest.sessions)} خلال ${validityLabel(longest.days)}. التفاصيل كاملة في جدول الباقات.`],
  ['أجيب معايا إيه في أول حصة؟',
    'لبس رياضي مريح، كوتشي، زجاجة مية وفوطة صغيرة. اسألنا على واتساب قبل أول حصة عن الجوانتي والأربطة.'],
  ['إزاي أعرف المواعيد وأحجز؟',
    `ابعت رسالة واتساب أو اتصل على ${PHONE.display}، قول الفرع والتدريب اللي يناسبك، وهنرد عليك بالمواعيد المتاحة.`]
];

const FIRST_TIME = [
  ['bolt', 'مش محتاج لياقة عالية', 'اللياقة بتيجي مع التمرين. بنبدأ من مستواك الحالي ونزوّد الحمل تدريجيًا.'],
  ['shield', 'مش هتتضرب في أول يوم', 'البداية تكنيك ووقفة وحركة رجلين ولكمات على الباد والكيس. الاحتكاك اختياري وبييجي بالتدريج.'],
  ['bag', 'تجيب معاك إيه؟', 'لبس رياضي مريح، كوتشي، مية وفوطة. اسأل على واتساب عن الجوانتي والأربطة قبل أول حصة.'],
  ['users', 'مناسب لسني؟', 'ابعتلنا السن والمستوى والهدف، ونرشحلك التدريب والمجموعة الأنسب ليك.'],
  ['coin', 'بكام؟', `الجماعي يبدأ من ${fromGroup} شهريًا، والفردي من ${fromPrivate}. كل الباقات معروضة بوضوح تحت.`],
  ['chat', 'بحجز إزاي؟', 'رسالة واتساب واحدة: قول الفرع والتدريب المناسب، ونرد عليك بالمواعيد المتاحة.']
];

const STEPS = [
  ['ابعت رسالة', 'على واتساب أو بمكالمة — قول هدفك ومستواك.'],
  ['نختار الفرع والميعاد', `الحي السابع أو الحي الثامن، في الوقت اللي يناسبك.`],
  ['ابدأ أول جولة', 'تعال بلبس رياضي، والكابتن هيبدأ معاك من الأساسيات.']
];

const SKILLS = [
  ['target', 'الوقفة والتوازن', 'الأساس اللي كل حاجة بتتبني عليه: وقفة ثابتة وحماية صح.'],
  ['steps', 'حركة الرجلين', 'تتحرك بخفة وتتحكم في المسافة بينك وبين المنافس.'],
  ['bolt', 'اللكمات والكومبينيشن', 'الجاب والكروس والهوك والأبركت وربطهم في سلاسل سريعة.'],
  ['shield', 'الدفاع والمراوغة', 'الصد والتفادي والرجوع بهجمة مضادة.'],
  ['heart', 'اللياقة والتحمل', 'كارديو وقوة وسرعة تخدم أداءك في الحلبة وبرّاها.'],
  ['star', 'الثقة والانضباط', 'تركيز والتزام بيتنقلوا معاك لحياتك اليومية.']
];

const CONTACT_LEVELS = [
  ['01', 'بدون احتكاك', 'تكنيك، شادو، حبل، وتمارين لياقة. مناسب لأول حصة.'],
  ['02', 'باد وكيس', 'لكمات حقيقية على الباد مع الكابتن وعلى الكيس الثقيل.'],
  ['03', 'سبارينج متحكم فيه', 'اختياري وبالتدريج، بحماية كاملة وبعد إتقان الدفاع.']
];

// ---------------- index ----------------
function home(b) {
  const body = `
        <section class="hero" aria-labelledby="hero-title">
            <picture class="hero-media">
                <source media="(max-width: 700px)" srcset="${b}assets/coach-training-720.webp">
                <img src="${b}assets/coach-training.webp" width="1200" height="800" alt="${COACH} في حلبة الأكاديمية" fetchpriority="high" decoding="async">
            </picture>
            <div class="hero-shade" aria-hidden="true"></div>
            <div class="container hero-inner">
                <p class="eyebrow hero-eyebrow"><span class="live-dot" aria-hidden="true"></span>مدينة نصر · الحي السابع والحي الثامن</p>
                <h1 id="hero-title">اتعلّم الملاكمة<br> <span class="gold-text">صح من أول يوم</span></h1>
                <p class="hero-lead">مع ${COACH}: تكنيك صح ولياقة أعلى، خطوة بخطوة وعلى قد مستواك.</p>
                <div class="hero-actions">
                    ${waButton(b, MESSAGES.book, 'احجز أول حصة')}
                    <a class="btn btn-ghost btn-lg" href="#pricing">الباقات والأسعار ${icon('arrow')}</a>
                </div>
                <ul class="hero-chips" role="list">
                    <li>${icon('check')}فردي أو جماعي</li>
                    <li>${icon('check')}مبتدئ أو متقدم</li>
                    <li>${icon('check')}من ${fromGroup} شهريًا</li>
                </ul>
            </div>
            <a class="scroll-cue" href="#programs" aria-label="انزل لبرامج التدريب"><span aria-hidden="true"></span></a>
        </section>

        ${ticker(['تكنيك', 'لياقة', 'سرعة', 'دفاع', 'ثقة', 'انضباط', 'قوة', 'تركيز'])}

        <section class="stats" aria-label="الأكاديمية بالأرقام">
            <div class="container stats-grid">
                <div class="stat" data-reveal><strong data-count="${BRANCHES.length}">${BRANCHES.length}</strong><span>فرع في مدينة نصر</span></div>
                <div class="stat" data-reveal><strong><span data-count="25">25</span><small>+</small></strong><span>سنة خبرة في التدريب منذ ${SINCE}</span></div>
                <div class="stat" data-reveal><strong><span data-count="${groupFrom.price}">${money(groupFrom.price)}</span><small>ج.م</small></strong><span>بداية الاشتراك الجماعي الشهري</span></div>
                <div class="stat" data-reveal><strong data-count="${MAX_SESSIONS}">${MAX_SESSIONS}</strong><span>حصة في باقة السنة</span></div>
            </div>
        </section>

        <section class="section" aria-labelledby="programs-title" id="programs">
            <div class="container">
                ${sectionHead({id: 'programs-title', eyebrow: 'البرامج', title: 'طريقتين للتدريب. <span class="gold-text">هدف واحد.</span>', lead: 'اختار اللي يناسب وقتك وهدفك — والكابتن هيكمل معاك.'})}
                <div class="program-grid">
                    <article class="program-card" data-reveal>
                        <img class="program-bg" src="${b}assets/atmos-gloves-640.webp" srcset="${b}assets/atmos-gloves-640.webp 640w, ${b}assets/atmos-gloves.webp 1264w" sizes="(max-width: 900px) 100vw, 50vw" width="1264" height="848" alt="" loading="lazy" decoding="async">
                        <div class="program-body">
                            <p class="contact-tag">${icon('shield')}الاحتكاك: حسب اختيارك</p>
                            <h3>التدريب الفردي <span>برايفت</span></h3>
                            <p>حصص خاصة مع الكابتن، تركيز كامل على مستواك وأهدافك.</p>
                            <ul class="check-list" role="list">
                                <li>${icon('check')}خطة على مقاس مستواك وهدفك</li>
                                <li>${icon('check')}تصحيح فوري للتكنيك</li>
                                <li>${icon('check')}مناسب للمبتدئين ولتطوير مهارة محددة</li>
                            </ul>
                            <div class="program-foot">
                                <p class="from-price">يبدأ من <strong>${fromPrivate}</strong> <span>/ ${sessionsLabel(privateFrom.sessions)}</span></p>
                                <a class="btn btn-gold" href="${wa(MESSAGES.individual)}">استفسر عن الفردي</a>
                            </div>
                        </div>
                    </article>
                    <article class="program-card" data-reveal>
                        <img class="program-bg" src="${b}assets/atmos-bag-640.webp" srcset="${b}assets/atmos-bag-640.webp 640w, ${b}assets/atmos-bag.webp 1264w" sizes="(max-width: 900px) 100vw, 50vw" width="1264" height="848" alt="" loading="lazy" decoding="async">
                        <div class="program-body">
                            <p class="contact-tag">${icon('users')}الاحتكاك: اختياري وبالتدريج</p>
                            <h3>التدريب الجماعي <span>جروب</span></h3>
                            <p>طاقة المجموعة بتدفعك لقدّام: لياقة وتكنيك في جو حماسي.</p>
                            <ul class="check-list" role="list">
                                <li>${icon('check')}أوفر سعر للحصة</li>
                                <li>${icon('check')}تمارين على الباد والكيس</li>
                                <li>${icon('check')}اسأل عن المجموعة المناسبة لمستواك</li>
                            </ul>
                            <div class="program-foot">
                                <p class="from-price">يبدأ من <strong>${fromGroup}</strong> <span>/ شهر</span></p>
                                <a class="btn btn-gold" href="${wa(MESSAGES.group)}">استفسر عن الجماعي</a>
                            </div>
                        </div>
                    </article>
                </div>
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="first-title" id="first-time">
            <div class="container">
                ${sectionHead({id: 'first-title', eyebrow: 'أول مرة؟', title: 'أول مرة تلبس جوانتي؟ <span class="gold-text">ولا يهمك.</span>', lead: 'أكتر الأسئلة اللي بتيجي في بال أي حد قبل أول حصة — بإجابات واضحة.'})}
                <div class="feature-grid">
                    ${FIRST_TIME.map(([ic, t, d]) => `<article class="feature" data-reveal><span class="feature-icon">${icon(ic)}</span><h3>${t}</h3><p>${d}</p></article>`).join('\n                    ')}
                </div>
            </div>
        </section>

        <section class="section" aria-labelledby="coach-title" id="coach">
            <div class="container coach-grid">
                <figure class="coach-photo" data-reveal>
                    <img src="${b}assets/coach-720.webp" srcset="${b}assets/coach-720.webp 720w, ${b}assets/coach.webp 1200w" sizes="(max-width: 900px) 100vw, 46vw" width="1200" height="900" alt="${COACH}" loading="lazy" decoding="async">
                    <figcaption><span class="eyebrow">المدرب الرئيسي</span>${COACH}</figcaption>
                </figure>
                <div class="coach-copy" data-reveal>
                    <p class="eyebrow">المدرب</p>
                    <h2 id="coach-title">${COACH}</h2>
                    <p class="section-lead">بيشرف بنفسه على التدريب الفردي والجماعي في فرعي الحي السابع والحي الثامن بمدينة نصر: ملاكمة، دفاع عن النفس، فيتنس وتخسيس — لكل الأعمار من الأطفال للمحترفين.</p>
                    <ul class="pillars" role="list">
                        ${CREDENTIALS.map(([ic, t, d]) => `<li><span>${icon(ic)}</span><div><h3>${t}</h3><p>${d}</p></div></li>`).join('\n                        ')}
                    </ul>
                    <blockquote class="coach-quote">«نحن لا نخرج أبطالًا في الحلبة فقط، بل نصنع أبطالًا في الحياة.»</blockquote>
                    ${waButton(b, MESSAGES.individual, 'كلّم الكابتن', 'btn btn-gold')}
                </div>
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="topics-title" id="topics">
            <div class="container">
                ${sectionHead({id: 'topics-title', eyebrow: 'مواضيع ونصائح', title: 'اتعلّم من الكابتن <span class="gold-text">حتى قبل أول حصة</span>', lead: 'شروحات مختصرة عن التكنيك وخطط النزال والتدريب الذكي والاستشفاء — بالصورة والشرح المكتوب.'})}
            </div>
            <div class="topic-ticker" data-ticker>
                <ul class="ticker-track" role="list" aria-label="أحدث المواضيع" data-latest-posts>
                    ${postTicker(published(POSTS), b, PHONE.wa)}
                </ul>
            </div>
            <div class="container">
                <div class="center-cta"><a class="btn btn-ghost btn-lg" href="${b}topics.html">كل المواضيع ${icon('arrow')}</a></div>
            </div>
        </section>

        <section class="section" aria-labelledby="steps-title" id="how">
            <div class="container">
                ${sectionHead({id: 'steps-title', eyebrow: 'إزاي تبدأ', title: '3 خطوات وتبقى في الحلبة'})}
                <ol class="steps" role="list">
                    ${STEPS.map(([t, d], i) => `<li class="step" data-reveal><span class="step-num">${i + 1}</span><h3>${t}</h3><p>${d}</p></li>`).join('\n                    ')}
                </ol>
                <div class="center-cta" data-reveal>${waButton(b, MESSAGES.book, 'ابدأ الخطوة الأولى')}</div>
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="pricing-title" id="pricing">
            <div class="container">
                ${sectionHead({id: 'pricing-title', eyebrow: 'الباقات', title: 'أسعار واضحة. <span class="gold-text">من غير مفاجآت.</span>', lead: 'كل باقة بعدد حصص ومدة صلاحية محددة — وسعر الحصة محسوب عشان تقارن بسهولة.'})}
                ${pricing()}
            </div>
        </section>

        <section class="section" aria-labelledby="branches-title" id="branches">
            <div class="container">
                ${sectionHead({id: 'branches-title', eyebrow: 'الفروع', title: 'فرعين في قلب مدينة نصر'})}
                <div class="branch-grid">
                    ${branches(b)}
                </div>
                ${scheduleNote()}
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="faq-title" id="faq">
            <div class="container faq-wrap">
                ${sectionHead({id: 'faq-title', eyebrow: 'أسئلة شائعة', title: 'عندك سؤال؟', lead: `لو سؤالك مش هنا، <a href="${wa(MESSAGES.general)}">ابعتهولنا على واتساب</a>.`})}
                ${faq(FAQ_COMMON)}
            </div>
        </section>

        <section class="section book" aria-labelledby="book-title" id="book">
            <div class="container book-grid">
                <div class="book-copy" data-reveal>
                    <p class="eyebrow">احجز الآن</p>
                    <h2 id="book-title">جاهز لأول <span class="gold-text">جولة؟</span></h2>
                    <p class="section-lead">املأ البيانات وهتتفتح رسالة واتساب جاهزة — ابعتها وهنرد عليك بالمواعيد المتاحة.</p>
                    <ul class="check-list" role="list">
                        <li>${icon('check')}رد سريع على واتساب</li>
                        <li>${icon('check')}من غير أي تسجيل أو حساب</li>
                        <li>${icon('check')}أو اتصل مباشرة: <a href="${tel}"><bdi dir="ltr">${PHONE.display}</bdi></a></li>
                    </ul>
                </div>
                <div class="book-card" data-reveal>
                    ${bookingForm(b)}
                </div>
            </div>
        </section>`;
  return page({
    b, page: 'index', body,
    footerMessage: MESSAGES.book,
    headOptions: {
      path: '',
      title: `${NAME} | تدريب ملاكمة في مدينة نصر`,
      description: `تدريب ملاكمة فردي وجماعي مع ${COACH} في الحي السابع والحي الثامن بمدينة نصر. باقات تبدأ من ${fromGroup} شهريًا. احجز أول حصة على واتساب.`,
      preload: [{href: 'assets/coach-training.webp', srcset: './assets/coach-training-720.webp 720w, ./assets/coach-training.webp 1200w'}],
      jsonLd: gymGraph()
    }
  });
}

// ---------------- training ----------------
function training(b) {
  const body = `
        <section class="page-hero" aria-labelledby="page-title">
            <picture class="page-hero-media" aria-hidden="true">
                <source media="(max-width: 700px)" srcset="${b}assets/atmos-gloves-640.webp">
                <img src="${b}assets/atmos-gloves.webp" width="1264" height="848" alt="" fetchpriority="high" decoding="async">
            </picture>
            <div class="container page-hero-inner">
                <p class="eyebrow">التدريب والأسعار</p>
                <h1 id="page-title">برامج <span class="gold-text">التدريب</span></h1>
                <p class="hero-lead">تعلّم أساسيات الملاكمة وطوّر مهاراتك ولياقتك مع ${COACH} — فردي أو مع مجموعة.</p>
                <div class="hero-actions">
                    ${waButton(b, MESSAGES.schedule, 'اسأل عن المواعيد والحجز')}
                    <a class="btn btn-ghost btn-lg" href="#pricing">شوف الباقات ${icon('arrow')}</a>
                </div>
            </div>
        </section>

        <section class="section" aria-labelledby="programs-title">
            <div class="container">
                ${sectionHead({id: 'programs-title', eyebrow: 'طرق التدريب', title: 'اختار <span class="gold-text">طريقتك</span>'})}
                <div class="detail-grid">
                    <article id="individual" class="detail-card" data-reveal>
                        <header><span class="feature-icon">${icon('target')}</span><div><h3>التدريب الفردي</h3><p class="contact-tag">${icon('shield')}الاحتكاك: حسب اختيارك</p></div></header>
                        <p>حصص مع المدرب بتركّز على مستواك. مناسبة لو محتاج وقتًا أطول للتدرّب على الأساسيات أو تحسين مهارة محددة.</p>
                        <h4>مناسب ليك لو</h4>
                        <ul class="check-list" role="list">
                            <li>${icon('check')}بتبدأ من الصفر وعايز أساس قوي بسرعة</li>
                            <li>${icon('check')}عندك هدف محدد: لياقة، دفاع، تكنيك، أو تحضير</li>
                            <li>${icon('check')}محتاج مواعيد تتفق عليها مع الكابتن</li>
                        </ul>
                        <div class="program-foot">
                            <p class="from-price">يبدأ من <strong>${fromPrivate}</strong> <span>/ ${sessionsLabel(privateFrom.sessions)}</span></p>
                            <a class="btn btn-gold" href="${wa(MESSAGES.individual)}">استفسر عن الفردي</a>
                        </div>
                    </article>
                    <article id="groups" class="detail-card" data-reveal>
                        <header><span class="feature-icon">${icon('users')}</span><div><h3>التدريب الجماعي</h3><p class="contact-tag">${icon('users')}الاحتكاك: اختياري وبالتدريج</p></div></header>
                        <p>حصص مع المجموعة تجمع بين اللياقة وتمارين الملاكمة. اسأل عن المجموعة المناسبة لمستواك ومواعيد التدريب.</p>
                        <h4>مناسب ليك لو</h4>
                        <ul class="check-list" role="list">
                            <li>${icon('check')}بتحب طاقة وحماس التمرين مع ناس</li>
                            <li>${icon('check')}عايز لياقة ومهارة بأوفر سعر للحصة</li>
                            <li>${icon('check')}ملتزم بمواعيد ثابتة كل أسبوع</li>
                        </ul>
                        <div class="program-foot">
                            <p class="from-price">يبدأ من <strong>${fromGroup}</strong> <span>/ شهر</span></p>
                            <a class="btn btn-gold" href="${wa(MESSAGES.group)}">استفسر عن الجماعي</a>
                        </div>
                    </article>
                </div>
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="skills-title">
            <div class="container">
                ${sectionHead({id: 'skills-title', eyebrow: 'المنهج', title: 'هتتعلم إيه؟', lead: 'منهج متدرّج من الأساسيات لحد الكومبينيشن والدفاع.'})}
                <div class="feature-grid">
                    ${SKILLS.map(([ic, t, d]) => `<article class="feature" data-reveal><span class="feature-icon">${icon(ic)}</span><h3>${t}</h3><p>${d}</p></article>`).join('\n                    ')}
                </div>
            </div>
        </section>

        <section class="section" aria-labelledby="levels-title">
            <div class="container">
                ${sectionHead({id: 'levels-title', eyebrow: 'مستويات الاحتكاك', title: 'أنت اللي بتحدد <span class="gold-text">السرعة</span>', lead: 'مفيش احتكاك إجباري. بتنتقل من مستوى للتاني لما تكون جاهز وبموافقة الكابتن.'})}
                <ol class="levels" role="list">
                    ${CONTACT_LEVELS.map(([n, t, d]) => `<li class="level" data-reveal><span class="level-num">${n}</span><h3>${t}</h3><p>${d}</p></li>`).join('\n                    ')}
                </ol>
            </div>
        </section>

        <section class="section section-alt" aria-labelledby="pricing-title" id="pricing">
            <div class="container">
                ${sectionHead({id: 'pricing-title', eyebrow: 'الباقات', title: 'كل الباقات <span class="gold-text">والأسعار</span>', lead: 'اختار عدد الحصص اللي يناسبك. كل ما الباقة أكبر، سعر الحصة أوفر.'})}
                ${pricing()}
            </div>
        </section>

        <section class="section" aria-labelledby="faq-title" id="faq">
            <div class="container faq-wrap">
                ${sectionHead({id: 'faq-title', eyebrow: 'أسئلة شائعة', title: 'قبل ما تبدأ'})}
                ${faq(FAQ_COMMON.slice(0, 5))}
            </div>
        </section>

        ${ctaBand({b, title: 'جاهز تبدأ تدريبك؟', text: 'ابعتلنا على واتساب وقول التدريب والفرع المناسبين ليك.', message: MESSAGES.schedule, image: 'atmos-wraps'})}`;
  return page({
    b, page: 'training', body,
    footerMessage: MESSAGES.schedule,
    headOptions: {
      path: 'training.html',
      title: `التدريب والأسعار | ${NAME}`,
      description: `برامج التدريب الفردي والجماعي للملاكمة مع ${COACH} في مدينة نصر وكل الباقات والأسعار: الجماعي من ${fromGroup} والفردي من ${fromPrivate}.`,
      preload: [{href: 'assets/atmos-gloves.webp', srcset: './assets/atmos-gloves-640.webp 640w, ./assets/atmos-gloves.webp 1264w'}],
      jsonLd: offerGraph()
    }
  });
}

// ---------------- gallery ----------------
const viewer = () => `<dialog id="photo-viewer" class="photo-viewer" aria-labelledby="photo-description">
                <div class="viewer-toolbar">
                    <button class="btn btn-ghost" id="photo-back" type="button">← رجوع</button>
                    <span id="photo-position" role="status"></span>
                    <button class="btn btn-ghost" id="photo-zoom" type="button" aria-pressed="false">تكبير</button>
                </div>
                <div class="viewer-stage" id="photo-stage"><img id="photo-full" alt=""></div>
                <div class="viewer-toolbar">
                    <button class="btn btn-ghost" id="photo-prev" type="button">السابقة</button>
                    <span id="photo-description"></span>
                    <button class="btn btn-ghost" id="photo-next" type="button">التالية</button>
                </div>
            </dialog>`;

function gallery(b) {
  const items = published(GALLERY);
  const body = `
        <section class="page-hero page-hero-compact" aria-labelledby="page-title">
            <div class="container page-hero-inner">
                <p class="eyebrow">من داخل الأكاديمية</p>
                <h1 id="page-title">معرض <span class="gold-text">الصور</span></h1>
                <p class="hero-lead">صور ${COACH} والأكاديمية، وكل الشروحات المصوّرة (الإنفوجراف) بجودة عالية. اضغط على أي صورة لعرضها بالحجم الكامل، وكبّرها لقراءة التفاصيل.</p>
            </div>
        </section>
        <section class="section section-tight" aria-label="الصور">
            <div class="container">
                ${filterBar(GALLERY_CATEGORIES, 'تصفية الصور حسب القسم')}
                <div class="photo-grid" data-gallery-grid data-lightbox-group>
                    ${items.map(item => galleryFigure(item, b)).join('\n                    ')}
                </div>
                <p class="empty-note" data-empty hidden>لا توجد صور في هذا القسم حاليًا.</p>
            </div>
            ${viewer()}
        </section>

        ${ctaBand({b, title: 'شوف الأجواء بنفسك', text: 'أحسن طريقة تعرف الأكاديمية هي أول حصة. احجز وتعال.', image: 'atmos-bag'})}`;
  return page({
    b, page: 'gallery', body, scripts: ['gallery.js'],
    footerMessage: MESSAGES.general,
    headOptions: {
      path: 'gallery.html',
      title: `معرض الصور | ${NAME}`,
      description: `صور ${COACH} وأجواء التدريب في ${NAME} بمدينة نصر، وشروحات مصوّرة عن التكنيك والتدريب والتغذية.`
    }
  });
}

// ---------------- topics (blog-style posts) ----------------
function topics(b) {
  const posts = published(POSTS);
  const body = `
        <section class="page-hero page-hero-compact" aria-labelledby="page-title">
            <div class="container page-hero-inner">
                <p class="eyebrow">من الكابتن ليك</p>
                <h1 id="page-title">مواضيع <span class="gold-text">ونصائح</span></h1>
                <p class="hero-lead">كل موضوع صورة أو فيديو وتحته شرح مكتوب: تكنيك، خطط نزال، تدريب ذكي، صحة واستشفاء. اقرأ، طبّق، واسأل الكابتن في الحصة.</p>
            </div>
        </section>
        <section class="section section-tight" aria-label="المواضيع">
            <div class="container">
                ${filterBar(CATEGORIES, 'تصفية المواضيع', [['video', 'فيديوهات']])}
                <details class="topic-index-box" open data-topic-index-box>
                    <summary>فهرس المواضيع <span data-topic-count>${posts.length}</span></summary>
                    <ol class="topic-index" role="list" data-topic-index>
                    ${topicIndex(posts)}
                    </ol>
                </details>
                <div class="post-feed" data-posts data-lightbox-group>
                ${posts.map((post, i) => postArticle(post, b, i)).join('\n                ')}
                </div>
                <p class="empty-note" data-empty hidden>لا توجد مواضيع في هذا القسم حاليًا.</p>
            </div>
            ${viewer()}
        </section>

        ${ctaBand({b, title: 'عايز تطبّق ده مع الكابتن؟', text: 'الشرح بيوضح الفكرة، والتدريب بيثبتها. احجز حصتك وابدأ صح.', image: 'atmos-gloves'})}`;
  return page({
    b, page: 'topics', body, scripts: ['gallery.js'],
    footerMessage: MESSAGES.general,
    headOptions: {
      path: 'topics.html',
      title: `مواضيع ونصائح الملاكمة | ${NAME}`,
      description: `نصائح وشروحات ملاكمة من ${COACH}: التكنيك وحركة القدمين، خطط الجولة، التدريب الذكي، النوم والتغذية والإحماء.`,
      jsonLd: blogGraph(posts)
    }
  });
}

// ---------------- contact ----------------
function contact(b) {
  const body = `
        <section class="page-hero page-hero-compact" aria-labelledby="page-title">
            <div class="container page-hero-inner">
                <p class="eyebrow">تواصل معانا</p>
                <h1 id="page-title">الفروع <span class="gold-text">والتواصل</span></h1>
                <p class="hero-lead">اتصل أو ابعت رسالة واتساب للاستفسار عن المواعيد والحجز.</p>
            </div>
        </section>

        <section class="section section-tight" aria-label="طرق التواصل">
            <div class="container contact-grid">
                <a class="contact-card contact-card-wa" href="${wa(MESSAGES.general)}" data-reveal>
                    <img src="${b}assets/whatsapp.svg" width="40" height="40" alt="">
                    <span><strong>واتساب</strong><small>الطريقة الأسرع للحجز والاستفسار</small></span>
                    ${icon('arrow')}
                </a>
                <div class="contact-card" data-reveal>
                    <span class="contact-card-icon">${icon('phone')}</span>
                    <span><strong><a href="${tel}"><bdi dir="ltr">${PHONE.display}</bdi></a></strong><small>اتصال مباشر</small></span>
                    <button class="copy-btn" type="button" data-copy="${PHONE.local}" hidden aria-label="انسخ رقم الهاتف">${icon('copy')}<span data-copy-label>نسخ</span></button>
                </div>
            </div>
        </section>

        <section class="section" aria-labelledby="branches-title" id="branches">
            <div class="container">
                ${sectionHead({id: 'branches-title', eyebrow: 'الفروع', title: 'فروع <span class="gold-text">مدينة نصر</span>'})}
                <div class="branch-grid">
                    ${branches(b, 2)}
                </div>
                ${scheduleNote()}
            </div>
        </section>

        <section class="section book" aria-labelledby="book-title" id="book">
            <div class="container book-grid">
                <div class="book-copy" data-reveal>
                    <p class="eyebrow">احجز الآن</p>
                    <h2 id="book-title">ابعت طلب <span class="gold-text">الحجز</span></h2>
                    <p class="section-lead">املأ البيانات وهتتفتح رسالة واتساب جاهزة باختياراتك — مش محتاج تكتب حاجة.</p>
                </div>
                <div class="book-card" data-reveal>
                    ${bookingForm(b)}
                </div>
            </div>
        </section>`;
  return page({
    b, page: 'contact', body,
    footerMessage: MESSAGES.general,
    headOptions: {
      path: 'contact.html',
      title: `الفروع والتواصل | ${NAME}`,
      description: `فروع ${NAME} في الحي السابع (Top Fighters Academy) والحي الثامن (Ion Gym) بمدينة نصر. رقم الحجز والاستفسار ${PHONE.display}.`,
      jsonLd: gymGraph()
    }
  });
}

// ---------------- 404 ----------------
function notFound(b) {
  const body = `
        <section class="page-hero page-hero-compact page-404" aria-labelledby="page-title">
            <div class="container page-hero-inner">
                <p class="big-404" aria-hidden="true">404</p>
                <h1 id="page-title">الصفحة <span class="gold-text">غير موجودة</span></h1>
                <p class="hero-lead">الرابط اللي فتحته غير متاح أو اتنقل. ارجع للرئيسية أو تواصل معانا.</p>
                <div class="hero-actions">
                    <a class="btn btn-gold btn-lg" href="${b}">الصفحة الرئيسية</a>
                    <a class="btn btn-ghost btn-lg" href="${b}contact.html">الفروع والتواصل</a>
                </div>
            </div>
        </section>`;
  return page({
    b, page: '404', body,
    headOptions: {path: '404.html', title: `الصفحة غير موجودة | ${NAME}`, description: 'الصفحة المطلوبة غير موجودة أو تم نقلها. ارجع للرئيسية أو تواصل مع أكاديمية العسال للملاكمة.', noindex: true}
  });
}

export const PAGES = [
  {file: 'index.html', render: () => home('./')},
  {file: 'training.html', render: () => training('./')},
  {file: 'topics.html', render: () => topics('./')},
  {file: 'gallery.html', render: () => gallery('./')},
  {file: 'contact.html', render: () => contact('./')},
  // 404.html is served for any missing path on GitHub Pages, so it uses absolute URLs.
  {file: '404.html', render: () => notFound(BASE_PATH)},
  {file: 'robots.txt', render: () => `User-agent: *\nDisallow: ${BASE_PATH}admin.html\nDisallow: ${BASE_PATH}account.html\nAllow: /\n\nSitemap: ${ORIGIN}sitemap.xml\n`},
  {file: 'sitemap.xml', render: () => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    ['', 'training.html', 'topics.html', 'gallery.html', 'contact.html'].map(path => `  <url><loc>${ORIGIN}${path}</loc></url>`).join('\n')}\n</urlset>\n`},
  // Default content for «إدارة الموقع» in the dashboard (copied into Supabase on the first save).
  {file: 'assets/content.json', render: () => JSON.stringify({posts: POSTS, gallery: GALLERY, settings: SETTINGS, categories: CATEGORIES, galleryCategories: GALLERY_CATEGORIES,
    phone: PHONE.local, branches: BRANCHES.map(({id, name, venue, street}) => ({id, name, venue, street}))}, null, 1) + '\n'}
];
