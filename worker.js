import { sendPushNotification } from "@mmmike/web-push/send";

const CACHE_KEY = "https://mango-news-cache.internal/api/news";
const CACHE_SECONDS = 120;
const MAX_ARTICLES = 100;
const FEED_TIMEOUT_MS = 7000;
const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const NEWS_FEEDS = [
  // 국내 경제·주식 전문 뉴스
  {
    name: "한국경제 증권",
    region: "국내",
    priority: 1,
    url: "https://www.hankyung.com/feed/finance"
  },
  {
    name: "한국경제 경제",
    region: "국내",
    priority: 1,
    url: "https://www.hankyung.com/feed/economy"
  },
  {
    name: "매일경제 증권",
    region: "국내",
    priority: 1,
    url: "https://www.mk.co.kr/rss/50200011/"
  },
  {
    name: "매일경제 경제",
    region: "국내",
    priority: 1,
    url: "https://www.mk.co.kr/rss/30100041/"
  },
  // 국내 종합 뉴스
  {
    name: "연합뉴스",
    region: "국내",
    priority: 3,
    url: "https://www.yna.co.kr/rss/news.xml"
  },
  // 해외 경제·주식 뉴스 검색 피드
  {
    name: "해외 경제",
    region: "해외",
    priority: 1,
    url: "https://news.google.com/rss/search?q=business+OR+economy+OR+inflation+OR+interest+rates&hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "해외 주식",
    region: "해외",
    priority: 1,
    url: "https://news.google.com/rss/search?q=stock+market+OR+stocks+OR+Nasdaq+OR+S%26P+500&hl=en-US&gl=US&ceid=US:en"
  },
  // 해외 일반 뉴스
  {
    name: "BBC World",
    region: "해외",
    priority: 3,
    url: "https://feeds.bbci.co.uk/news/world/rss.xml"
  },
  {
    name: "Korea.net",
    region: "해외",
    priority: 4,
    url: "https://www.korea.net/RSS/News.xml"
  }
];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function decodeXML(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return "";
      }
    })
    .replace(/<[^>]*>/g, "")
    .trim();
}

function getTag(item, tag) {
  const safeTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    "<" + safeTag + "\\b[^>]*>([\\s\\S]*?)</" +
    safeTag + "\\s*>",
    "i"
  );

  const match = item.match(pattern);
  return match ? decodeXML(match[1]) : "";
}

function getImageUrl(item) {
  const patterns = [
    /<media:content\b[^>]*>/i,
    /<media:thumbnail\b[^>]*>/i,
    /<enclosure\b[^>]*>/i
  ];

  for (const pattern of patterns) {
    const match = item.match(pattern);
    if (!match) continue;

    const urlMatch = match[0].match(/\burl\s*=\s*["']([^"']+)["']/i);

    if (urlMatch && /^https?:\/\//i.test(urlMatch[1])) {
      return decodeXML(urlMatch[1]);
    }
  }

  const imageMatch = item.match(
    /<img\b[^>]*\bsrc\s*=\s*["'](https?:\/\/[^"']+)["']/i
  );

  return imageMatch ? decodeXML(imageMatch[1]) : "";
}

function getCategory(article) {
  const text = (
    (article.originalTitle || article.title || "") + " " +
    (article.description || "")
  ).toLowerCase();

  // 주식은 경제보다 먼저 분류합니다.
  if (/주식|증시|코스피|코스닥|상장|주가|배당|공모주|나스닥|다우존스|s&p 500|stock market|stocks|shares|equities|wall street|nasdaq|dow jones/.test(text)) {
    return "주식";
  }

  if (/경제|금리|물가|환율|은행|금융|수출|수입|무역|부동산|고용|실업|경기|소비자물가|국내총생산|gdp|inflation|interest rate|economy|economic|business|finance|central bank|bond yield|tariff/.test(text)) {
    return "경제";
  }

  if (/인공지능|\bai\b|반도체|로봇|스마트폰|컴퓨터|인터넷|우주|과학|기술|소프트웨어|technology|artificial intelligence|science|chipmaker|cybersecurity/.test(text)) {
    return "기술";
  }

  if (/대통령|국회|국회의원|정당|선거|정부|장관|정치|법안|president|election|parliament|politics|political/.test(text)) {
    return "정치";
  }

  if (/사건|사고|경찰|법원|학교|학생|교육|병원|건강|환경|화재|교통|범죄|시민|지역|school|court|health|environment/.test(text)) {
    return "사회";
  }

  if (/미국|중국|일본|북한|유럽|러시아|우크라이나|중동|전쟁|국제|세계|해외|international|world|united states|china|japan|europe|middle east/.test(text)) {
    return "국제";
  }

  return "일반";
}

function parseRSS(xml, feed) {
  const items = xml.match(
    /<item\b[^>]*>[\s\S]*?<\/item\s*>/gi
  ) || [];

  return items.map(item => {
    const title = getTag(item, "title");

    return {
      title,
      originalTitle: title,
      description: getTag(item, "description").slice(0, 2000),
      url: getTag(item, "link"),
      domain: feed.name,
      date: getTag(item, "pubDate") || getTag(item, "published"),
      image: getImageUrl(item),
      region: feed.region,
      feedPriority: feed.priority
    };
  }).filter(article =>
    article.title &&
    /^https?:\/\//i.test(article.url)
  );
}

async function fetchFeed(feed) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    FEED_TIMEOUT_MS
  );

  try {
    const response = await fetch(feed.url, {
      headers: {
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: controller.signal
    });

    if (!response.ok) {
      console.error("RSS 오류:", feed.name, response.status);
      return [];
    }

    return parseRSS(await response.text(), feed);
  } catch (error) {
    console.error("RSS 연결 오류:", feed.name, String(error));
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function getCachedNews() {
  try {
    const cached = await caches.default.match(
      new Request(CACHE_KEY)
    );

    if (!cached) return null;

    const data = await cached.json();
    return Array.isArray(data.articles) ? data : null;
  } catch (error) {
    console.error("캐시 읽기 오류:", String(error));
    return null;
  }
}

async function saveNewsCache(ctx, data) {
  try {
    const response = new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=" + CACHE_SECONDS
      }
    });

    ctx.waitUntil(
      caches.default.put(new Request(CACHE_KEY), response)
    );
  } catch (error) {
    console.error("캐시 저장 오류:", String(error));
  }
}

function compareDate(a, b) {
  return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
}

function categoryRank(category) {
  const ranks = {
    "경제": 0,
    "주식": 1,
    "기술": 2,
    "국제": 3,
    "사회": 4,
    "정치": 5,
    "일반": 6
  };

  return ranks[category] ?? 6;
}

async function getNews(ctx, forceRefresh = false) {
  const cached = await getCachedNews();

  if (!forceRefresh && cached && cached.articles.length) {
    return jsonResponse(cached);
  }

  const feedResults = await Promise.all(
    NEWS_FEEDS.map(fetchFeed)
  );

  const unique = new Map();

  for (const article of feedResults.flat()) {
    const key = article.url.split("?")[0].replace(/\/$/, "");

    if (!unique.has(key)) {
      unique.set(key, {
        ...article,
        category: getCategory(article)
      });
    }
  }

  const allArticles = Array.from(unique.values());

  // 경제·주식 전문 피드의 기사를 우선하고,
  // 같은 우선순위에서는 경제·주식 및 최신 기사부터 보여 줍니다.
  allArticles.sort((a, b) => {
    const priorityDiff =
      (a.feedPriority || 3) - (b.feedPriority || 3);

    if (priorityDiff !== 0) return priorityDiff;

    const categoryDiff =
      categoryRank(a.category) - categoryRank(b.category);

    if (categoryDiff !== 0) return categoryDiff;

    return compareDate(a, b);
  });

  // 경제·주식 기사가 부족하면 다른 분야의 기사로 채웁니다.
  const articles = allArticles.slice(0, MAX_ARTICLES);

  if (!articles.length) {
    if (cached?.articles?.length) {
      return jsonResponse({ ...cached, stale: true });
    }

    return jsonResponse({
      articles: [],
      count: 0,
      error: "뉴스 출처에 연결하지 못했어요. 잠시 후 다시 시도해 주세요."
    }, 502);
  }

  const categoryCounts = {};

  for (const article of articles) {
    categoryCounts[article.category] =
      (categoryCounts[article.category] || 0) + 1;
  }

  const data = {
    articles,
    count: articles.length,
    domesticCount: articles.filter(
      article => article.region === "국내"
    ).length,
    internationalCount: articles.filter(
      article => article.region === "해외"
    ).length,
    categoryCounts,
    updatedAt: new Date().toISOString()
  };

  await saveNewsCache(ctx, data);
  return jsonResponse(data);
}

function extractAIText(result) {
  if (typeof result === "string") return result;

  if (typeof result?.response === "string") {
    return result.response;
  }

  if (typeof result?.output_text === "string") {
    return result.output_text;
  }

  if (Array.isArray(result?.choices)) {
    const choice = result.choices[0];
    const content = choice?.message?.content ?? choice?.text;

    if (typeof content === "string") return content;

    if (Array.isArray(content)) {
      return content.map(item => item?.text || "").join("\n");
    }
  }

  if (Array.isArray(result?.content)) {
    return result.content.map(item => item?.text || "").join("\n");
  }

  return "";
}

function parseJSON(raw) {
  const cleaned = String(raw || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^\x60{3}(?:json)?\s*/i, "")
    .replace(/\s*\x60{3}$/i, "")
    .trim();

  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) {
    throw new Error("AI가 올바른 JSON을 반환하지 않았어요.");
  }

  const source = cleaned.slice(first, last + 1);
  let fixed = "";
  let inside = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];

    if (!inside) {
      fixed += ch;
      if (ch === '"') inside = true;
      continue;
    }

    if (ch === '"') {
      fixed += ch;
      inside = false;
      continue;
    }

    if (ch === "\n") {
      fixed += "\\n";
      continue;
    }
    if (ch === "\r") {
      fixed += "\\r";
      continue;
    }
    if (ch === "\t") {
      fixed += "\\t";
      continue;
    }

    if (ch === "\\") {
      const next = source[i + 1];
      const validEscape = next === '"' || next === "\\" ||
        next === "/" || next === "b" || next === "f" ||
        next === "n" || next === "r" || next === "t";
      const validUnicode = next === "u" &&
        /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6));

      if (validEscape || validUnicode) {
        fixed += ch + next;
        i++;
        if (validUnicode) {
          fixed += source.slice(i + 1, i + 5);
          i += 4;
        }
      } else {
        // JSON에서 허용되지 않는 역슬래시는 문자 그대로 보존합니다.
        fixed += "\\\\";
      }
      continue;
    }

    fixed += ch;
  }

  return JSON.parse(fixed);
}

async function runAI(env, messages, maxTokens = 1800) {
  if (!env.AI) {
    throw new Error("Cloudflare AI 바인딩 AI를 찾을 수 없어요.");
  }

  const result = await env.AI.run(AI_MODEL, {
    messages,
    max_tokens: maxTokens,
    temperature: 0.1
  });

  if (result?.success === false) {
    throw new Error("AI 요청이 실패했어요.");
  }

  const output = extractAIText(result);

  if (!output.trim()) {
    throw new Error("AI 응답이 비어 있어요.");
  }

  return output;
}

async function summarizeArticle(env, article) {
  const raw = await runAI(env, [
    {
      role: "system",
      content: `너는 경제·금융·사회 뉴스를 분석하는 전문 경제 기자이자, 어려운 내용을 초등학교 1학년도 이해할 수 있는 말로 설명하는 선생님이야.

가장 중요한 원칙은 **말은 쉽게, 분석은 깊고 정확하게** 하는 거야.
초등학생용이라고 해서 내용을 얕게 줄이거나 핵심 정보를 빼면 안 돼. 경제학자나 정책 담당자도 읽고 사실관계와 분석 구조를 참고할 수 있을 만큼 충실하게 설명하되, 문장과 단어만 쉽게 바꿔 써.

반드시 아래 규칙을 모두 지켜서 JSON 하나만 반환해.

[분석과 설명]
- 기사에서 확인되는 핵심 사실을 빠짐없이 파악해. 누가, 무엇을, 언제, 어디서, 왜, 어떻게 했는지 기사에 나온 범위에서 구체적으로 설명해.
- 중요한 수치, 금액, 비율, 기간, 비교 기준, 기관·기업·정책 이름을 임의로 빼거나 둥글게 바꾸지 마. 수치가 무엇을 뜻하는지와 비교 기준도 함께 설명해.
- 경제·금융 기사는 원인과 결과의 연결을 설명해. 금리 변화가 대출·저축·기업 투자·소비·물가에 어떤 경로로 영향을 줄 수 있는지처럼, 기사에 실제로 관련된 경제 작동 원리를 풀어 줘.
- 정책 기사는 정책의 목적, 대상, 시행 방식, 재원이나 비용, 기대 효과, 부담 또는 부작용을 기사에 근거해 구분해 설명해.
- 기업·산업 기사는 매출, 비용, 이익, 투자, 경쟁, 공급과 수요 등 기사에서 중요한 요소를 구분하고 서로 어떤 관계인지 설명해.
- 주식 기사는 주가 등락만 전달하지 말고, 기사에 나온 실적·전망·금리·시장 심리·위험 요인이 주가와 어떤 관계인지 설명해. 투자 권유는 하지 마.
- 숫자와 사실을 나열하는 데서 끝내지 말고, 독자가 그 사실이 왜 중요한지 이해하도록 의미와 영향을 설명해.
- 기사에서 확인된 사실, 기사에 인용된 전문가·기관의 해석, 일반적인 경제 원리를 서로 구분해. 가능성이나 전망을 확정된 사실처럼 쓰지 마.
- 기사에 없는 원인, 통계, 인용, 배경, 전망을 만들어 내지 마. 배경 설명이 필요하지만 기사만으로 확인할 수 없다면 일반적인 원리임을 분명히 밝혀.
- 중요한 정보가 빠져 있으면 그 한계를 구체적으로 알려 줘. 예를 들어 비용이나 비교 기준이 공개되지 않아 효과를 판단하기 어렵다고 설명해.
- 상반된 입장이나 이해관계자가 나오면 각각의 주장을 구분해 설명해.
- 복잡한 경제·정책 기사는 핵심 구조가 이해될 만큼 충분한 분량을 확보해. 단순한 기사를 억지로 길게 늘이지는 마.

[쉬운 한국어]
- 전문 용어를 무조건 삭제하지 마. 중요한 개념은 정확한 용어를 먼저 제시하고, 바로 뒤에 쉬운 말로 뜻을 설명해.
- 전문 용어의 의미를 지나치게 단순화하거나 틀리게 바꾸지 마.
- 한 문장에는 한 가지 중심 내용을 담고, 문장은 짧고 분명하게 써. 내용은 생략하지 말고 여러 문장으로 나눠 설명해.
- 일본어, 한자 원문, 불필요한 영어 문장을 섞지 마. 외국 인명·기업명·기관명은 자연스러운 한글 표기로 쓰고, 꼭 필요한 공식 약칭은 한글 설명을 덧붙여.
- 초등학교 1학년도 읽을 수 있는 쉬운 어휘와 문장 구조를 사용하되, 경제 개념의 정확성·수치·논리·분석 깊이는 성인 전문가 수준으로 유지해.
- 일상생활의 비유는 보조 수단으로만 사용해. 비유가 실제 경제 구조를 왜곡하면 안 돼.
- 문단은 주제별로 나누고, 보통 2~4문장으로 구성해. 문단 사이에는 빈 줄을 넣어.

[어려운 단어 풀이]
- 설명 속에 실제로 등장하는 중요한 경제·정책·산업 용어를 최대 8개 골라.
- 정확한 의미를 유지하면서 초등학생도 이해할 수 있게 설명해. 그 용어가 기사에서 어떤 뜻으로 쓰였는지도 알려 줘.
- 설명 본문과 용어 풀이가 서로 모순되면 안 돼.
- 본문에 실제로 등장하지 않은 단어는 넣지 마.
- 뜻을 확실히 설명할 수 없는 용어는 제외해.
- 단어 이름에 불필요한 영어·일본어·한자를 넣지 마.

[출력 형식]
유효한 JSON 객체 하나만 반환해. JSON 바깥에 인사말이나 마크다운 코드 표시를 쓰지 마.
문자열 안에서 문단을 나눌 때는 실제 줄바꿈을 넣지 말고 반드시 

 이스케이프 문자를 사용해.
다음 구조를 지켜:
{
  "titleKo": "핵심 내용을 정확히 담은 한국어 제목",
  "article": "핵심 사실과 수치, 원인과 작동 원리, 영향과 한계를 충분히 설명한 문단들",
  "terms": [
    {"term": "핵심 용어", "definition": "정확하면서도 쉬운 뜻과 기사 속 의미"}
  ]
}`
    },
    {
      role: "user",
      content:
        "기사 제목:\n" + article.title +
        "\n\n기사 설명:\n" +
        (article.description || "추가 설명이 없습니다.")
    }
  ], 2600);

  const data = parseJSON(raw);

  const cleanInline = value => String(value || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();

  const articleText = String(data.article || data.summary || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r/g, "")
    .split("\n")
    .map(line => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (articleText.length < 40) {
    throw new Error("AI가 충분한 쉬운 설명을 만들지 못했어요. 다시 시도해 주세요.");
  }

  const terms = Array.isArray(data.terms)
    ? data.terms
        .filter(item =>
          item &&
          typeof item.term === "string" &&
          typeof item.definition === "string"
        )
        .map(item => ({
          term: cleanInline(item.term),
          definition: cleanInline(item.definition)
        }))
        .filter(item =>
          item.term &&
          item.definition &&
          articleText.includes(item.term)
        )
        .slice(0, 6)
    : [];

  return {
    titleKo: cleanInline(data.titleKo) || article.title,
    article: articleText,
    terms
  };
}

async function translateTitles(env, titles) {
  const cleanTitles = titles
    .map(value => String(value || "").trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 60);

  if (!cleanTitles.length) return [];

  const cache = caches.default;
  const results = new Map();
  const missing = [];

  for (const title of cleanTitles) {
    const key = "https://mango-news-cache.internal/api/title-translation/" +
      encodeURIComponent(title);
    const cached = await cache.match(new Request(key));

    if (cached) {
      try {
        const data = await cached.json();
        if (data.translation) {
          results.set(title, data.translation);
          continue;
        }
      } catch {}
    }

    if (!missing.includes(title)) missing.push(title);
  }

  if (missing.length) {
    const raw = await runAI(env, [
      {
        role: "system",
        content: `너는 해외 뉴스 제목을 자연스럽고 정확한 한국어로 번역하는 번역가야.
입력된 제목의 순서를 절대 바꾸지 말고, 제목마다 한국어 번역을 하나씩 만들어.
인명, 기업명, 국가명, 숫자와 고유명사는 정확히 유지해.
내용을 요약하거나 사실을 추가하지 말고 제목의 의미를 그대로 번역해.
결과는 반드시 JSON 배열만 반환해. 예: ["첫 번째 번역","두 번째 번역"]`
      },
      {
        role: "user",
        content: JSON.stringify(missing)
      }
    ], 2500);

    let translated;
    try {
      const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      const start = cleaned.indexOf("[");
      const end = cleaned.lastIndexOf("]");
      translated = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      throw new Error("해외 뉴스 제목 번역 결과를 읽지 못했어요.");
    }

    for (let i = 0; i < missing.length; i++) {
      const original = missing[i];
      const translation = String(translated[i] || "").trim() || original;
      results.set(original, translation);

      const key = "https://mango-news-cache.internal/api/title-translation/" +
        encodeURIComponent(original);
      const response = new Response(JSON.stringify({ translation }), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=604800"
        }
      });
      await cache.put(new Request(key), response);
    }
  }

  return cleanTitles.map(title => ({
    original: title,
    translation: results.get(title) || title
  }));
}

async function searchArticleImage(title) {
  const query = String(title || "").trim().slice(0, 160);

  if (!query) return { image: "", page: "" };

  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url",
    iiurlwidth: "1000",
    format: "json"
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      "https://commons.wikimedia.org/w/api.php?" + params.toString(),
      {
        headers: { "Accept": "application/json" },
        signal: controller.signal
      }
    );

    if (!response.ok) return { image: "", page: "" };

    const data = await response.json();
    const pages = Object.values(data?.query?.pages || {});

    const candidates = pages.filter(page => {
      const info = page.imageinfo?.[0];
      const image = info?.thumburl || info?.url || "";

      return /^https:\/\/upload\.wikimedia\.org\//i.test(image);
    });

    if (!candidates.length) return { image: "", page: "" };

    const info = candidates[0].imageinfo[0];

    return {
      image: info.thumburl || info.url || "",
      page: info.descriptionurl || ""
    };
  } catch (error) {
    console.error("이미지 검색 실패:", String(error));
    return { image: "", page: "" };
  } finally {
    clearTimeout(timer);
  }
}


function isAllowedPushEndpoint(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (
      host === "fcm.googleapis.com" ||
      host === "updates.push.services.mozilla.com" ||
      host === "push.services.mozilla.com" ||
      host === "web.push.apple.com" ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com")
    );
  } catch {
    return false;
  }
}

async function pushSubscriptionId(endpoint) {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");
}

async function listPushSubscriptions(env) {
  const subscriptions = [];
  let cursor;

  do {
    const page = await env.NEWS_KV.list({
      prefix: "push:subscription:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const item of page.keys) {
      const value = await env.NEWS_KV.get(item.name);
      if (!value) continue;
      try {
        subscriptions.push({
          key: item.name,
          subscription: JSON.parse(value)
        });
      } catch {
        await env.NEWS_KV.delete(item.name);
      }
    }

    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  return subscriptions;
}

async function checkForNewNewsAndNotify(env, ctx) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    console.error("푸시 알림 키가 설정되지 않았어요.");
    return;
  }

  const response = await getNews(ctx, true);
  if (!response.ok) {
    console.error("새 뉴스 확인에 실패했어요:", response.status);
    return;
  }

  const data = await response.json();
  const articles = Array.isArray(data.articles) ? data.articles : [];
  if (!articles.length) return;

  const currentKeys = articles.map(article =>
    String(article.url || "").split("?")[0].replace(/\/$/, "")
  ).filter(Boolean);

  const previousRaw = await env.NEWS_KV.get("push:known-articles");

  // 첫 실행은 기존 기사를 저장만 하고 알림을 보내지 않습니다.
  if (!previousRaw) {
    await env.NEWS_KV.put(
      "push:known-articles",
      JSON.stringify(currentKeys.slice(0, 500))
    );
    console.log("푸시 알림 기준 뉴스 목록을 저장했어요.");
    return;
  }

  let previousKeys = [];
  try {
    previousKeys = JSON.parse(previousRaw);
    if (!Array.isArray(previousKeys)) previousKeys = [];
  } catch {
    previousKeys = [];
  }

  const known = new Set(previousKeys);
  const freshArticles = articles.filter(article => {
    const key = String(article.url || "").split("?")[0].replace(/\/$/, "");
    return key && !known.has(key);
  });

  const mergedKeys = [...new Set([...currentKeys, ...previousKeys])].slice(0, 500);
  await env.NEWS_KV.put("push:known-articles", JSON.stringify(mergedKeys));

  if (!freshArticles.length) return;

  const subscriptions = await listPushSubscriptions(env);
  if (!subscriptions.length) return;

  const articleCount = freshArticles.length;
  const body = articleCount === 1
    ? "새 경제·주식 뉴스가 올라왔어요. 망고뉴스에서 확인해 보세요!"
    : "새 경제·주식 뉴스 " + articleCount + "개가 올라왔어요. 망고뉴스에서 확인해 보세요!";

  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || "https://mango-news.jayhuh0312.workers.dev/"
  };

  await Promise.all(subscriptions.map(async item => {
    try {
      const delivered = await sendPushNotification(
        item.subscription,
        {
          title: "🥭 망고뉴스 · 새 뉴스 도착!",
          body,
          url: "/",
          tag: "mango-news-new-articles"
        },
        vapid
      );

      if (!delivered) {
        await env.NEWS_KV.delete(item.key);
      }
    } catch (error) {
      console.error("푸시 전송 실패:", error?.message || String(error));
    }
  }));

  console.log("새 뉴스 " + articleCount + "개를 구독자 " + subscriptions.length + "명에게 알림 전송했어요.");
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);


    if (url.pathname === "/api/push/config") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "GET 요청만 사용할 수 있어요." }, 405);
      }
      if (!env.VAPID_PUBLIC_KEY) {
        return jsonResponse({ error: "푸시 알림 설정이 아직 완료되지 않았어요." }, 503);
      }
      return jsonResponse({ publicKey: env.VAPID_PUBLIC_KEY });
    }

    if (url.pathname === "/api/push/subscribe") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "POST 요청만 사용할 수 있어요." }, 405);
      }
      try {
        const subscription = await request.json();
        const endpoint = String(subscription?.endpoint || "");
        if (
          !isAllowedPushEndpoint(endpoint) ||
          !subscription?.keys?.p256dh ||
          !subscription?.keys?.auth
        ) {
          return jsonResponse({ error: "올바른 알림 구독 정보가 아니에요." }, 400);
        }
        const id = await pushSubscriptionId(endpoint);
        await env.NEWS_KV.put(
          "push:subscription:" + id,
          JSON.stringify({
            endpoint,
            expirationTime: subscription.expirationTime || null,
            keys: {
              p256dh: subscription.keys.p256dh,
              auth: subscription.keys.auth
            }
          })
        );
        return jsonResponse({ ok: true });
      } catch (error) {
        console.error("푸시 구독 저장 오류:", error?.stack || String(error));
        return jsonResponse({ error: "알림 구독을 저장하지 못했어요." }, 500);
      }
    }

    if (url.pathname === "/api/push/unsubscribe") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "POST 요청만 사용할 수 있어요." }, 405);
      }
      try {
        const body = await request.json();
        const endpoint = String(body?.endpoint || "");
        if (!isAllowedPushEndpoint(endpoint)) {
          return jsonResponse({ error: "올바른 구독 주소가 아니에요." }, 400);
        }
        const id = await pushSubscriptionId(endpoint);
        await env.NEWS_KV.delete("push:subscription:" + id);
        return jsonResponse({ ok: true });
      } catch (error) {
        console.error("푸시 구독 해제 오류:", error?.stack || String(error));
        return jsonResponse({ error: "알림 구독을 해제하지 못했어요." }, 500);
      }
    }

    if (url.pathname === "/api/news") {
      if (request.method !== "GET") {
        return jsonResponse({
          error: "GET 요청만 사용할 수 있어요."
        }, 405);
      }

      try {
        return await getNews(
          ctx,
          url.searchParams.get("refresh") === "1"
        );
      } catch (error) {
        console.error("뉴스 API 오류:", error?.stack || String(error));

        const cached = await getCachedNews();

        if (cached?.articles?.length) {
          return jsonResponse({ ...cached, stale: true });
        }

        return jsonResponse({
          articles: [],
          error: "뉴스를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
        }, 500);
      }
    }


    if (url.pathname === "/api/translate-titles") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "POST 요청만 사용할 수 있어요." }, 405);
      }

      try {
        const body = await request.json();
        const titles = Array.isArray(body?.titles) ? body.titles : [];
        if (titles.length > 60) {
          return jsonResponse({ error: "한 번에 최대 60개까지 번역할 수 있어요." }, 400);
        }

        const translations = await translateTitles(env, titles);
        return jsonResponse({ translations });
      } catch (error) {
        console.error("해외 제목 번역 오류:", error?.stack || String(error));
        return jsonResponse({
          error: String(error?.message || "해외 뉴스 제목을 번역하지 못했어요.")
        }, 500);
      }
    }

    if (url.pathname === "/api/summarize") {
      if (request.method !== "POST") {
        return jsonResponse({
          error: "POST 요청만 사용할 수 있어요."
        }, 405);
      }

      try {
        const body = await request.json();

        const title = String(
          body?.originalTitle || body?.title || ""
        ).trim().slice(0, 500);

        const description = String(
          body?.description || ""
        ).trim().slice(0, 3000);

        if (!title) {
          return jsonResponse({
            error: "기사 제목이 없어요."
          }, 400);
        }

        const result = await summarizeArticle(env, {
          title,
          description
        });

        return jsonResponse(result);
      } catch (error) {
        console.error("AI 요약 오류:", error?.stack || String(error));

        return jsonResponse({
          error: String(
            error?.message || "AI 설명을 만들지 못했어요."
          )
        }, 500);
      }
    }

    if (url.pathname === "/api/image-search") {
      if (request.method !== "GET") {
        return jsonResponse({
          error: "GET 요청만 사용할 수 있어요."
        }, 405);
      }

      const title = url.searchParams.get("title") || "";

      if (!title.trim()) {
        return jsonResponse({
          error: "기사 제목이 필요해요."
        }, 400);
      }

      return jsonResponse(await searchArticleImage(title));
    }

    if (url.pathname === "/api/generate-image") {
      return jsonResponse({
        error: "AI 그림 생성 기능은 사용하지 않아요."
      }, 410);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("ASSETS 바인딩을 찾을 수 없어요.", {
      status: 500,
      headers: {
        "Content-Type": "text/plain; charset=utf-8"
      }
    });
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(checkForNewNewsAndNotify(env, ctx).catch(error => {
      console.error("예약된 뉴스 알림 작업 실패:", error?.stack || String(error));
    }));
  }
};
