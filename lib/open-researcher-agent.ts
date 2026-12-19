import FirecrawlApp from '@mendable/firecrawl-js';
import { executeCorpusSearch } from './corpus-search';
import {
  billDetailContent,
  billTextSearchContent,
  lookupSectionContent,
  resolveCitationContent,
  searchBillsContent,
  searchCasesContent,
  searchDisciplineContent,
  searchFormsContent,
  searchJuryInstructionsContent,
  searchRulesContent,
} from './dataset-search';
import { calculateDeadline } from './deadlines';
import { createChat, type ChatOptions, type LlmMessage } from './llm';
import { findRelatedAuthorities, formatRelatedAuthorities, parseAuthorityRef } from './related';
import { searchOpenData } from './live-search';

// Clients are cached per key. The key can come from the environment or from a
// request (the UI lets a visitor supply their own), so caching by key keeps
// both paths working without one request's key leaking into the next.
// FIRECRAWL_BASE_URL points the SDK at a proxy or a self-hosted deployment;
// without it the SDK talks to https://api.firecrawl.dev.
const firecrawlClients = new Map<string, FirecrawlApp>();

function getFirecrawlClient(apiKeyOverride?: string): FirecrawlApp {
  const apiKey = apiKeyOverride?.trim() || process.env.FIRECRAWL_API_KEY;
  if (!apiKey) {
    throw new Error('FIRECRAWL_API_KEY environment variable is not set');
  }
  const apiUrl = process.env.FIRECRAWL_BASE_URL?.replace(/\/+$/, '') || null;
  const cacheKey = `${apiKey}::${apiUrl ?? ''}`;
  const cached = firecrawlClients.get(cacheKey);
  if (cached) return cached;
  const client = new FirecrawlApp({ apiKey, apiUrl });
  firecrawlClients.set(cacheKey, client);
  // Keep the cache small: one entry per key in use, not one per key ever seen.
  if (firecrawlClients.size > 20) {
    const oldest = firecrawlClients.keys().next().value;
    if (oldest !== undefined) firecrawlClients.delete(oldest);
  }
  return client;
}

// The model, provider, and thinking configuration all live in lib/llm.ts:
// Sarvam AI (sarvam-105b) is the default, Anthropic is the fallback.
const RESEARCH_MAX_TOKENS =
  Number.parseInt(process.env.LLM_MAX_TOKENS || '', 10) || 8192;

// How many model turns (each may include tool calls) one research run may take.
// The upstream template recursed with no bound, so a model that kept calling
// tools could run until the platform killed the function.
const MAX_RESEARCH_STEPS = Number.parseInt(process.env.LLM_MAX_STEPS || '', 10) || 16;

// Type definitions
interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: string;
    properties: Record<string, unknown>;
    required?: string[];
  };
}

interface FirecrawlSearchResult {
  success?: boolean;
  data?: Array<{
    url?: string;
    title?: string;
    description?: string;
    markdown?: string;
    links?: string[];
    screenshot?: string;
    metadata?: {
      title?: string;
      description?: string;
    };
  }>;
  error?: string;
}

interface FirecrawlScrapeResult {
  success?: boolean;
  data?: {
    url?: string;
    markdown?: string;
    links?: string[];
    screenshot?: string;
    metadata?: {
      title?: string;
      description?: string;
    };
  };
  markdown?: string;
  links?: string[];
  screenshot?: string;
  metadata?: {
    title?: string;
    description?: string;
  };
  error?: string;
  statusCode?: number;
  message?: string;
}

// Define our research tools
const tools: ToolDefinition[] = [
  {
    name: "web_search",
    description: "Search the web and optionally scrape content from results. Supports Google search operators (site:, intitle:, etc.). Set scrape_content=true to extract full content. For listing/counting items, the search results preview is often sufficient.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query"
        },
        limit: {
          type: "number",
          description: "Number of results to return",
          default: 5
        },
        scrape_content: {
          type: "boolean",
          description: "Whether to scrape the content of search results",
          default: false
        },
        tbs: {
          type: "string",
          description: "Time-based search filter (e.g., 'qdr:w' for past week)",
          enum: ["qdr:h", "qdr:d", "qdr:w", "qdr:m", "qdr:y"]
        }
      },
      required: ["query"]
    }
  },
  {
    name: "deep_scrape",
    description: "Scrape a single URL and optionally follow its links for deeper analysis. Best for detailed research or when you need content from multiple linked pages. For simple queries, a single page scrape is usually sufficient.",
    input_schema: {
      type: "object",
      properties: {
        source_url: {
          type: "string",
          description: "The source URL to extract links from"
        },
        link_filter: {
          type: "string",
          description: "Regex pattern to filter which links to scrape (e.g., '/blog/', '/docs/')"
        },
        max_depth: {
          type: "number",
          description: "Maximum depth of links to follow (1 = direct links only)",
          default: 1
        },
        max_links: {
          type: "number",
          description: "Maximum number of links to scrape per level",
          default: 5
        },
        formats: {
          type: "array",
          items: { type: "string" },
          description: "Output formats for scraped content",
          default: ["markdown"]
        }
      },
      required: ["source_url"]
    }
  },
  {
    name: "analyze_content",
    description: "Analyze scraped content to extract specific information, patterns, or insights. Use this to process content you've already fetched rather than fetching more.",
    input_schema: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "Content to analyze"
        },
        analysis_type: {
          type: "string",
          enum: ["sentiment", "key_facts", "trends", "summary", "credibility"],
          description: "Type of analysis to perform"
        },
        context: {
          type: "string",
          description: "Additional context for the analysis"
        }
      },
      required: ["content", "analysis_type"]
    }
  },
  {
    name: "search_california_law",
    description: "Search California law: the full text of the California codes, including Penal, Civil, Family, Evidence, Health and Safety, and Government, plus the California Rules of Court, judicial forms, legislation, and case law annotations. Use this for any question about California law, and use it alongside web_search. For the actual statutory text, California law is the primary source. Optionally pass a dataset code such as PEN, CIV, FAM, EVID, CCP, GOV, HSC, WIC, BPC, or VEH to search one code.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query: keywords, a phrase, or a citation such as a section number"
        },
        dataset: {
          type: "string",
          description: "Optional dataset code to restrict the search (e.g. PEN, CIV, FAM, EVID, CCP, GOV, HSC)"
        },
        limit: {
          type: "number",
          description: "Number of records to return",
          default: 5
        }
      },
      required: ["query"]
    }
  },
  {
    name: "lookup_section",
    description: "Read one specific California statute in full, by code abbreviation and section number — e.g. CIV 1946, CCP 1161 or PEN 459. Use after search_california_law to pull the complete text of a section you want to quote exactly, with its legislative history and repealed status.",
    input_schema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "Code abbreviation, e.g. CIV, CCP, PEN, FAM"
        },
        section: {
          type: "string",
          description: "Section number, e.g. 1946 or 1950.5"
        }
      },
      required: ["code", "section"]
    }
  },
  {
    name: "search_bills",
    description: "Search the catalog of bills and measures of the 2025-2026 California legislative session (subject, number, author, current status). Use for questions about what the Legislature passed, pending bills, vetoed measures, or a bill's author. Only CHAPTERED bills are law; results state each bill's status and link to its official text on leginfo.legislature.ca.gov.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Subject keywords, a measure number (AB 1, SB 50), or an author name"
        },
        limit: {
          type: "number",
          description: "Number of bills to return",
          default: 6
        }
      },
      required: ["query"]
    }
  },
  {
    name: "search_forms",
    description: "Search the complete catalog of statewide Judicial Council forms (1,670 forms): form numbers, titles, plain-language descriptions, mandatory-use flags, effective dates, topic categories, official PDF links, form-information pages, and translation availability. Use this whenever a question involves a court form, a form number (FL-100, DV-110, CR-101, UD-100, SC-100), mandatory versus optional forms, filing paperwork, or self-help forms. Query with the topic phrase a filer would use or the exact form number; when you know the series, pass it as prefix (FL, DV, FW, UD, SC, GC, JV, CR, APP, POS).",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Topic terms and/or a form number, e.g. \"domestic violence restraining order\" or \"DV-110\""
        },
        prefix: {
          type: "string",
          description: "Restrict to one form series, e.g. FL, DV, CR, JV, GC, SC, UD, APP, POS"
        },
        mandatory_only: {
          type: "boolean",
          description: "Only return forms adopted for mandatory use"
        },
        limit: {
          type: "number",
          description: "Number of forms to return",
          default: 10
        }
      },
      required: ["query"]
    }
  },
  {
    name: "search_rules",
    description: "Search the California Rules of Court (all 1,501 rules, full text) — procedural rules for trial and appellate courts: deadlines, filings, continuances, service, motions, appeals. A named rule number (e.g. \"rule 3.1300\") is matched exactly. Use for questions about court procedure.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Procedural topic or a rule number"
        },
        limit: {
          type: "number",
          description: "Number of rules to return",
          default: 5
        }
      },
      required: ["query"]
    }
  },
  {
    name: "search_cases",
    description: "Search California case law: family case annotations from the local corpus (decision summaries with their linked Family Code sections), plus live published California Supreme Court and Court of Appeal opinions via CourtListener. Use for how courts have interpreted or applied a statute, or for elements and standards. Annotations are summaries of decisions, not the law itself; treat them as pointers.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Legal terms or case topic, at least 4 characters"
        },
        limit: {
          type: "number",
          description: "Number of local annotations to return",
          default: 5
        }
      },
      required: ["query"]
    }
  },
  {
    name: "search_jury_instructions",
    description: "Search the Judicial Council of California Civil Jury Instructions (CACI, 2026 edition — 667 instructions with full text): the elements, definitions, and advisory instructions juries are given in civil cases. A named instruction number (e.g. \"CACI 4100\", \"VF-2500\") is matched exactly. Use for questions about what a jury must be instructed on, elements of a civil claim, or how claims are framed for a jury.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Instruction topic, or an instruction number like 'CACI 4100'"
        },
        limit: {
          type: "number",
          description: "Number of instructions to return",
          default: 5
        }
      },
      required: ["query"]
    }
  },
  {
    name: "search_discipline",
    description: "Search California Commission on Judicial Performance (CJP) public discipline records: published decisions, orders of suspension, removal, retirement, censure, and public admonishments against California California judges \u2014 real disciplinary documents with judge names, dates, and dispositions. Use for questions about judicial misconduct, what discipline judges have received, or the disciplinary process. Relay dispositions and dates exactly; these are published disciplinary documents, not rumors.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Judicial-conduct topic, a judge name, or a discipline type"
        },
        limit: {
          type: "number",
          description: "Number of documents to return",
          default: 5
        }
      },
      required: ["query"]
    }
  },
  {
    name: "bill_text_search",
    description: "Keyword search over the FULL TEXT of California bills for a legislative session (live from leginfo.legislature.ca.gov via Firecrawl). Matches bills whose text contains the words — far deeper than subject-line search. Only available when a Firecrawl key is configured; otherwise use search_bills on the local catalog.",
    input_schema: {
      type: "object",
      properties: {
        keyword: {
          type: "string",
          description: "Words to search in bill text, e.g. 'civil discovery'"
        },
        page: {
          type: "number",
          description: "Result page (10 per page)",
          default: 1
        },
        session_year: {
          type: "string",
          description: "Session code, e.g. 20252026 (default)"
        }
      },
      required: ["keyword"]
    }
  },
  {
    name: "bill_detail",
    description: "Live detail for one California bill by measure (e.g. 'AB-1930' or 'SB 50'): its current text and digest, its status and last milestone, its complete action history, or its roll-call votes. Use after finding a bill (search_bills or bill_text_search) to answer where a measure stands. Only available when a Firecrawl key is configured.",
    input_schema: {
      type: "object",
      properties: {
        measure: {
          type: "string",
          description: "Measure like 'AB-1930', 'SB50', 'ACA-3'"
        },
        detail: {
          type: "string",
          enum: ["text", "status", "history", "votes"],
          description: "Which detail to fetch"
        },
        session_year: {
          type: "string",
          description: "Session code, e.g. 20252026 (default)"
        }
      },
      required: ["measure", "detail"]
    }
  },
  {
    name: "find_related_authorities",
    description: "The authority network around one statute or code section: which sections officially reference it, which sections it references, which case annotations are linked to it, and which West's Digest topics cite the connected case law. Use after finding a section to map everything that bears on it before answering. Instant and offline.",
    input_schema: {
      type: "object",
      properties: {
        citation: {
          type: "string",
          description: "A citation such as 'FAM 2030', 'Family Code 1600', or 'CIV 1950.5'"
        },
        code: {
          type: "string",
          description: "Code abbreviation (FAM, CCP, PEN...) when giving the section separately"
        },
        section: {
          type: "string",
          description: "Section number when given separately from the code"
        }
      }
    }
  },
  {
    name: "resolve_citation",
    description: "Pull the exact record for a citation the question already names: 'CIV 1950.5' or 'Penal Code 459' (statutes), 'rule 3.1300' (Rules of Court), 'RPC 1.1' (Rules of Professional Conduct), 'AB 1930' (bills), 'FL-100' (Judicial Council forms), 'Moore v. Bedard' (case annotations). Use when a specific authority is named and you need its text, status, or form details rather than a ranked search.",
    input_schema: {
      type: "object",
      properties: {
        citation: {
          type: "string",
          description: "The citation to resolve, e.g. 'CCP 1167' or 'rule 8.104'"
        }
      },
      required: ["citation"]
    }
  },
  {
    name: "calculate_deadline",
    description: "Compute a California court deadline from a trigger date and quote the governing rule text. Rules: motion_notice (papers due 16 court days before the hearing, CCP 1005), family_motion_notice (ROC 3.1300, same count), ud_answer (unlawful detainer answer, 10 days after service excluding weekends and judicial holidays, CCP 1167), rent_demand_3day (three-day pay-or-quit notice period, CCP 1161), appeal_notice (notice of appeal, earliest of 60 days after notice of entry / 180 days after entry, ROC 8.104), set_aside_default (six-month outside limit, CCP 473), creditor_claim (probate claims, later of 4 months after letters or 60 days after notice, PROB 9100). Court days exclude weekends and judicial holidays per Gov Code 6700 and CCP 135. Always pass the trigger date as YYYY-MM-DD and relay the tool's caveat that local rules and the court calendar control.",
    input_schema: {
      type: "object",
      properties: {
        rule: {
          type: "string",
          enum: ["motion_notice", "family_motion_notice", "ud_answer", "rent_demand_3day", "appeal_notice", "set_aside_default", "creditor_claim"],
          description: "Which deadline rule to compute"
        },
        date: {
          type: "string",
          description: "Trigger date, YYYY-MM-DD (hearing date, service date, judgment date, letters-issued date...)"
        },
        date2: {
          type: "string",
          description: "Optional second trigger date for rules with two alternative periods (appeal_notice, creditor_claim)"
        },
        served_by_mail: {
          type: "boolean",
          description: "True when service was by mail (CCP 1013 extends response periods five calendar days)"
        }
      },
      required: ["rule", "date"]
    }
  },
  {
    name: "search_open_data",
    description: "Search data.ca.gov, California's open data portal: datasets published by state agencies and many cities and counties — crime, housing, budgets, permits, contracts, transit, service requests. Keyless and live. Use when the question is about what government records or data exist, about a specific agency's publications, or about local conditions; give the reader the portal links so they can pull the raw data.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "What to look for, e.g. 'Los Angeles county building permits' or 'statewide crime statistics'"
        },
        limit: {
          type: "number",
          description: "How many datasets to return (default 5, max 10)"
        }
      },
      required: ["query"]
    }
  }
];

// Execute Firecrawl search with two-step approach
async function executeWebSearch(query: string, limit: number = 5, scrapeContent: boolean = false, tbs?: string, firecrawlApiKey?: string): Promise<{ content: string; screenshots: Array<{ url: string; screenshot?: string }> }> {
  // Performing firecrawl search
  
  const screenshots: Array<{ url: string; screenshot?: string }> = [];
  
  try {
    // Step 1: First search without scraping to get metadata
    const searchOptions: { limit: number; scrapeOptions: { formats: string[] }; tbs?: string } = {
      limit,
      scrapeOptions: {
        formats: [] // Empty formats array means no scraping
      }
    };

    if (tbs) {
      searchOptions.tbs = tbs;
    }

    const metadataResults = await getFirecrawlClient(firecrawlApiKey).search(query, searchOptions) as FirecrawlSearchResult;
    
    if (!metadataResults.data || metadataResults.data.length === 0) {
      return { content: "No search results found.", screenshots: [] };
    }

    let output = `Found ${metadataResults.data.length} results:\n\n`;
    
    // Display all results with metadata
    for (const [index, result] of metadataResults.data.entries()) {
      output += `[${index + 1}] ${result.title}\n`;
      output += `URL: ${result.url}\n`;
      output += `Description: ${result.description}\n`;
      output += '\n';
    }

    // Step 2: If scraping is requested, decide which URLs to scrape based on metadata
    if (scrapeContent) {
      // Dynamic filtering logic based on query intent and search results
      
      // Analyze query for intent signals
      const querySignals = {
        wantsRecent: /latest|recent|newest|new|today|yesterday|this week|this month/i.test(query),
        wantsBlog: /blog|post|article|news|update|announce/i.test(query),
        wantsDocs: /documentation|docs|api|reference|guide|tutorial|how to/i.test(query),
        hasTimeFilter: !!tbs,
        hasSiteFilter: /site:/i.test(query)
      };
      
      const urlsToScrape = metadataResults.data
        .filter((result, index) => {
          const text = `${result.title} ${result.description} ${result.url}`.toLowerCase();
          
          // Always include top results when no specific filters
          if (!querySignals.wantsRecent && !querySignals.wantsBlog && !querySignals.wantsDocs) {
            return index < Math.min(limit, 5);
          }
          
          // For time-sensitive queries, include all results (they're already filtered by search)
          if (querySignals.wantsRecent || querySignals.hasTimeFilter) {
            return true;
          }
          
          // For content-type specific queries, use smart matching
          if (querySignals.wantsBlog || querySignals.wantsDocs) {
            // Check URL patterns
            try {
              const url = new URL(result.url!);
              const pathLower = url.pathname.toLowerCase();
              
              if (querySignals.wantsBlog && (pathLower.includes('blog') || pathLower.includes('post') || 
                  pathLower.includes('article') || pathLower.includes('news'))) {
                return true;
              }
              
              if (querySignals.wantsDocs && (pathLower.includes('doc') || pathLower.includes('api') || 
                  pathLower.includes('guide') || pathLower.includes('reference'))) {
                return true;
              }
            } catch {}
            
            // Also check title/description for relevant terms
            if (querySignals.wantsBlog && /blog|post|article|published|wrote/i.test(text)) {
              return true;
            }
            
            if (querySignals.wantsDocs && /documentation|api|guide|tutorial|reference/i.test(text)) {
              return true;
            }
          }
          
          // Default: include top results
          return index < 3;
        })
        .map(result => result.url);

      // Scraping URLs

      if (urlsToScrape.length > 0) {
        // Now search again with scraping enabled
        const scrapeOptions: { limit: number; scrapeOptions: { formats: string[] }; tbs?: string } = {
          limit,
          scrapeOptions: {
            formats: ["markdown"]
          }
        };

        if (tbs) {
          scrapeOptions.tbs = tbs;
        }

        const scrapedResults = await getFirecrawlClient(firecrawlApiKey).search(query, scrapeOptions) as FirecrawlSearchResult;
        
        // Add scraped content to output
        output += `\nScraped content:\n\n`;
        
        // Process scraped results
        const scrapedWithMetadata = [];
        
        for (const [index, result] of (scrapedResults.data || []).entries()) {
          // Only include scraped content for our selected URLs
          if (result.url && urlsToScrape.includes(result.url) && result.markdown) {
            // Store screenshot if available
            if (result.screenshot) {
              screenshots.push({ url: result.url, screenshot: result.screenshot });
            }
            
            // Try to extract date from content if query suggests time-sensitivity
            let dateFound = null;
            if (querySignals.wantsRecent || querySignals.wantsBlog) {
              // Look for common date patterns in the content
              const datePatterns = [
                /(\w+ \d{1,2}, \d{4})/g,  // "June 12, 2025"
                /(\d{4}-\d{2}-\d{2})/g,    // "2025-06-12"
                /(\d{1,2}\/\d{1,2}\/\d{4})/g,  // "6/12/2025"
                /(\d{1,2} \w+ \d{4})/g    // "12 June 2025"
              ];
              
              // Check multiple locations for dates
              const searchText = [
                result.markdown.substring(0, 1000), // Check beginning
                result.metadata?.description || '',
                result.metadata?.title || ''
              ].join(' ');
              
              for (const pattern of datePatterns) {
                const matches = searchText.match(pattern);
                if (matches && matches.length > 0) {
                  // Try to parse and validate the date
                  try {
                    const testDate = new Date(matches[0]);
                    if (!isNaN(testDate.getTime()) && testDate.getFullYear() >= 2020) {
                      dateFound = matches[0];
                      break;
                    }
                  } catch {}
                }
              }
            }
            
            scrapedWithMetadata.push({
              ...result,
              index: index + 1,
              dateFound,
              relevanceScore: index // Lower index = higher relevance from search
            });
          }
        }
        
        // Sort results based on query intent
        if (scrapedWithMetadata.length > 0) {
          scrapedWithMetadata.sort((a, b) => {
            // For time-sensitive queries, prioritize by date
            if (querySignals.wantsRecent && (a.dateFound || b.dateFound)) {
              if (!a.dateFound && !b.dateFound) return a.relevanceScore - b.relevanceScore;
              if (!a.dateFound) return 1;
              if (!b.dateFound) return -1;
              
              try {
                const dateA = new Date(a.dateFound);
                const dateB = new Date(b.dateFound);
                return dateB.getTime() - dateA.getTime(); // Newest first
              } catch {
                return a.relevanceScore - b.relevanceScore;
              }
            }
            
            // Otherwise, maintain search relevance order
            return a.relevanceScore - b.relevanceScore;
          });
        }
        
        // Display the results
        for (const result of scrapedWithMetadata) {
          output += `[${result.index}] ${result.title} (scraped)\n`;
          output += `URL: ${result.url}\n`;
          if (result.dateFound) {
            output += `Date: ${result.dateFound}\n`;
          }
          
          // Include first 500 chars of scraped content
          const preview = result.markdown ? result.markdown.substring(0, 500).replace(/\n+/g, ' ') : '';
          output += `Content preview: ${preview}...\n`;
          
          if (result.links && result.links.length > 0) {
            output += `Links found: ${result.links.length} (first 3: ${result.links.slice(0, 3).join(', ')})\n`;
          }
          
          output += '\n';
        }
      }
    }
    
    return { content: output, screenshots };
  } catch (error) {
    // Search error occurred
    return { 
      content: `Error performing search: ${error instanceof Error ? error.message : 'Unknown error'}`,
      screenshots: []
    };
  }
}

// Analyze content with various methods
async function analyzeContent(content: string, analysisType: string, context?: string): Promise<string> {
  // Performing analysis
  
  switch (analysisType) {
    case 'sentiment':
      // Simple sentiment analysis based on keywords
      const positiveWords = ['success', 'growth', 'improve', 'innovation', 'breakthrough', 'leading', 'advanced'];
      const negativeWords = ['challenge', 'risk', 'concern', 'threat', 'decline', 'issue', 'problem'];
      
      const contentLower = content.toLowerCase();
      const positiveMatches = positiveWords.filter(word => contentLower.includes(word));
      const negativeMatches = negativeWords.filter(word => contentLower.includes(word));
      
      const sentiment = positiveMatches.length > negativeMatches.length ? 'Positive' : 
                       negativeMatches.length > positiveMatches.length ? 'Negative' : 'Neutral';
      
      return `Sentiment Analysis:\n` +
             `Overall: ${sentiment}\n` +
             `Positive indicators: ${positiveMatches.join(', ') || 'none'}\n` +
             `Negative indicators: ${negativeMatches.join(', ') || 'none'}\n` +
             `Context considered: ${context || 'general analysis'}`;

    case 'key_facts':
      // Extract sentences with numbers, percentages, or key terms
      const sentences = content.split(/[.!?]/).filter(s => s.trim());
      const keyFacts = sentences
        .filter(s => /\d+%|\$\d+|\d+ (million|billion)|first|largest|leading/i.test(s))
        .slice(0, 5)
        .map(s => s.trim());
      
      return `Key Facts Extracted:\n${keyFacts.map((fact, i) => `${i + 1}. ${fact}`).join('\n')}`;

    case 'trends':
      // Identify trend indicators
      const trendPatterns = {
        'Growth': /increas|grow|rise|expand|surge/i,
        'Decline': /decreas|fall|drop|declin|reduc/i,
        'Innovation': /new|innovat|breakthrough|cutting-edge|advanced/i,
        'Adoption': /adopt|implement|deploy|integrat|using/i,
      };
      
      const identifiedTrends: string[] = [];
      for (const [trend, pattern] of Object.entries(trendPatterns)) {
        if (pattern.test(content)) {
          identifiedTrends.push(trend);
        }
      }
      
      return `Trend Analysis:\n` +
             `Identified trends: ${identifiedTrends.join(', ') || 'No clear trends'}\n` +
             `Market direction: ${identifiedTrends.includes('Growth') ? 'Positive' : 'Mixed'}\n` +
             `Innovation signals: ${identifiedTrends.includes('Innovation') ? 'Strong' : 'Limited'}`;

    case 'summary':
      // Extract most important sentences
      const allSentences = content.split(/[.!?]/).filter(s => s.trim().length > 20);
      const importantSentences = allSentences
        .filter(s => /announc|launch|report|study|research|found|develop/i.test(s))
        .slice(0, 3);
      
      return `Executive Summary:\n${importantSentences.join('. ')}.`;

    case 'credibility':
      // Assess source credibility indicators
      const credibilityFactors = {
        'Has citations': /according to|study|research|report|survey/i.test(content),
        'Includes data': /\d+%|\$\d+|statistics|data/i.test(content),
        'Official source': /\.gov|\.edu|official|announce/i.test(content),
        'Recent info': /2024|2025|recent|latest|new/i.test(content),
      };
      
      const credibilityScore = Object.values(credibilityFactors).filter(v => v).length;
      
      return `Credibility Assessment:\n` +
             Object.entries(credibilityFactors).map(([factor, present]) => 
               `${factor}: ${present ? 'yes' : 'no'}`
             ).join('\n') +
             `\nCredibility score: ${credibilityScore}/4`;

    default:
      return `Analysis type "${analysisType}" completed.`;
  }
}

// Deep scrape functionality
async function executeDeepScrape(
  sourceUrl: string, 
  linkFilter?: string, 
  maxDepth: number = 1, 
  maxLinks: number = 5,
  formats: string[] = ["markdown"],
  firecrawlApiKey?: string
): Promise<{ content: string; screenshots: Array<{ url: string; screenshot?: string }> }> {
  // Performing firecrawl scrape
  
  const screenshots: Array<{ url: string; screenshot?: string }> = [];
  
  try {
    // First, scrape the source page to get links and screenshot
    
    let sourceResult;
    try {
      sourceResult = await getFirecrawlClient(firecrawlApiKey).scrapeUrl(sourceUrl, {
        formats: ['markdown', 'links', 'screenshot@fullPage']
      });
    } catch (scrapeError) {
      // Scrape failed
      return { 
        content: `Failed to scrape URL: ${scrapeError instanceof Error ? scrapeError.message : 'Unknown error'}`,
        screenshots: []
      };
    }

    // Firecrawl v1 returns data at the top level of the response
    const data = (sourceResult as FirecrawlScrapeResult).data || (sourceResult as FirecrawlScrapeResult);
    
    if (!data.markdown) {
      // No content found
      return { 
        content: `Failed to scrape source URL: No content found\n\nTip: Try using web_search with scrape_content=true for better results.`,
        screenshots: []
      };
    }
    
    // Store screenshot if available
    if (data.screenshot) {
      screenshots.push({ url: sourceUrl, screenshot: data.screenshot });
    }

    let output = `Source page scraped successfully\n`;
    output += `Title: ${data.metadata?.title || 'Unknown'}\n\n`;
    
    // Add the main page content
    if (data.markdown) {
      const contentPreview = data.markdown.length > 3000 ? 
        data.markdown.substring(0, 3000) + '...\n[Content truncated]' : 
        data.markdown;
      output += `Page content:\n${contentPreview}\n\n`;
    }
    
    // Only follow links if explicitly requested with a filter
    if (!linkFilter) {
      output += `\nFound ${data.links?.length || 0} links on this page.\n`;
      output += `To follow specific links, use the link_filter parameter (e.g., link_filter: "/blog/[^/]+$" for blog posts).\n`;
      return { content: output, screenshots };
    }

    // Extract and filter links
    const allLinks: string[] = data.links || [];
    let filteredLinks = allLinks;
    
    const filterRegex = new RegExp(linkFilter, 'i');
    filteredLinks = allLinks.filter((link: string) => filterRegex.test(link));
    output += `Filtered to ${filteredLinks.length} links matching pattern "${linkFilter}"\n\n`;

    // Limit the number of links to scrape
    const linksToScrape = filteredLinks.slice(0, maxLinks);
    
    if (linksToScrape.length === 0) {
      output += "No links to scrape after filtering.\n";
      return { content: output, screenshots };
    }

    output += `Following ${linksToScrape.length} links:\n`;
    
    // Scrape each link in parallel
    const scrapePromises = linksToScrape.map(async (link: string) => {
      try {
        const result = await getFirecrawlClient(firecrawlApiKey).scrapeUrl(link, { 
          formats: [...formats, 'screenshot@fullPage'] as ("markdown" | "html" | "content" | "rawHtml" | "links" | "screenshot" | "screenshot@fullPage" | "extract" | "json" | "changeTracking")[]
        });
        
        // Handle both response formats
        const resultData = (result as FirecrawlScrapeResult).data || (result as FirecrawlScrapeResult);
        if ((result as FirecrawlScrapeResult).success && resultData.markdown) {
          // Store screenshot if available
          if (resultData.screenshot) {
            screenshots.push({ url: link, screenshot: resultData.screenshot });
          }
          
          return {
            url: link,
            title: resultData.metadata?.title || 'Unknown',
            description: resultData.metadata?.description || '',
            content: resultData.markdown?.substring(0, 500) || '',
            links: resultData.links?.length || 0,
            hasScreenshot: !!resultData.screenshot
          };
        }
        return null;
      } catch {
        // Failed to scrape link
        return null;
      }
    });

    const results = await Promise.all(scrapePromises);
    const successfulScrapes = results.filter(r => r !== null);
    
    output += `\nSuccessfully scraped ${successfulScrapes.length} pages:\n\n`;
    
    for (const [index, result] of successfulScrapes.entries()) {
      if (result) {
        output += `[${index + 1}] ${result.title}\n`;
        output += `URL: ${result.url}\n`;
        output += `Description: ${result.description}\n`;
        output += `Content preview: ${result.content}...\n`;
        if (result.hasScreenshot) {
          output += `Screenshot captured.\n`;
        }
        if (maxDepth > 1 && result.links > 0) {
          output += `Sub-links available: ${result.links} (depth ${maxDepth - 1} remaining)\n`;
        }
        output += '\n';
      }
    }
    
    return { content: output, screenshots };
  } catch (error) {
    // Deep scrape error occurred
    return { 
      content: `Error performing deep scrape: ${error instanceof Error ? error.message : 'Unknown error'}`,
      screenshots: []
    };
  }
}

// Tools that work with no API key at all: everything reading the local corpus
// or doing local analysis. The web tools (including live leginfo bill detail)
// need a Firecrawl key. Rather than failing a whole research run because one
// source is unconfigured, offer only the tools that can actually execute.
const KEYLESS_TOOLS = new Set([
  'search_california_law',
  'lookup_section',
  'search_bills',
  'search_forms',
  'search_rules',
  'search_cases',
  'search_jury_instructions',
  'search_discipline',
  'analyze_content',
  'find_related_authorities',
  'resolve_citation',
  'calculate_deadline',
  'search_open_data',
]);

export function availableTools(firecrawlApiKey?: string): ToolDefinition[] {
  return firecrawlApiKey?.trim() || process.env.FIRECRAWL_API_KEY
    ? tools
    : tools.filter((tool) => KEYLESS_TOOLS.has(tool.name));
}

function systemPromptFor(toolset: ToolDefinition[]): string {
  const hasWeb = toolset.some((tool) => tool.name === 'web_search');
  return hasWeb
    ? SYSTEM_PROMPT
    : `${SYSTEM_PROMPT}\n\nNote: web search, scraping and live leginfo bill detail are not configured in this deployment. Do not attempt to use them. Answer from California law alone with the corpus tools (search_california_law, lookup_section, search_bills, search_forms, search_rules, search_cases, search_jury_instructions), and if a question genuinely needs live web data, say so plainly instead of guessing.`;
}

// Execute tool based on name
export async function executeTool(toolName: string, input: Record<string, unknown>, firecrawlApiKey?: string): Promise<{ content: string; screenshots?: Array<{ url: string; screenshot?: string }> }> {
  const firecrawlKey = firecrawlApiKey?.trim() || process.env.FIRECRAWL_API_KEY;
  switch (toolName) {
    case 'web_search':
      if (!firecrawlKey) {
        return { content: 'Web search is not configured in this deployment. Use search_california_law against California law instead.' };
      }
      return await executeWebSearch(
        input.query as string, 
        (input.limit as number) || 5, 
        (input.scrape_content as boolean) || false,
        input.tbs as string | undefined,
        firecrawlKey
      );
    case 'deep_scrape':
      if (!firecrawlKey) {
        return { content: 'Web scraping is not configured in this deployment. Use search_california_law against California law instead.' };
      }
      return await executeDeepScrape(
        input.source_url as string,
        input.link_filter as string | undefined,
        (input.max_depth as number) || 1,
        (input.max_links as number) || 5,
        (input.formats as string[]) || ['markdown'],
        firecrawlKey
      );
    case 'analyze_content':
      return { content: await analyzeContent(input.content as string, input.analysis_type as string, input.context as string | undefined) };
    case 'search_california_law':
      return await executeCorpusSearch(
        input.query as string,
        input.dataset as string | undefined,
        (input.limit as number) || 5
      );
    case 'lookup_section':
      return await lookupSectionContent(String(input.code ?? ''), String(input.section ?? ''));
    case 'search_bills':
      return await searchBillsContent(String(input.query ?? ''), (input.limit as number) || 6);
    case 'search_forms':
      return await searchFormsContent(String(input.query ?? ''), {
        prefix: input.prefix as string | undefined,
        mandatoryOnly: input.mandatory_only as boolean | undefined,
        limit: (input.limit as number) || 10,
      });
    case 'search_rules':
      return await searchRulesContent(String(input.query ?? ''), (input.limit as number) || 5);
    case 'search_cases':
      return await searchCasesContent(String(input.query ?? ''), (input.limit as number) || 5);
    case 'search_jury_instructions':
      return await searchJuryInstructionsContent(String(input.query ?? ''), (input.limit as number) || 5);
    case 'search_discipline':
      return await searchDisciplineContent(String(input.query ?? ''), (input.limit as number) || 5);
    case 'bill_text_search':
      return await billTextSearchContent(String(input.keyword ?? ''), {
        page: input.page as number | undefined,
        sessionYear: input.session_year as string | undefined,
        firecrawlApiKey,
      });
    case 'bill_detail': {
      const rawDetail = String(input.detail ?? 'status');
      const detail = (['text', 'status', 'history', 'votes'] as const).includes(rawDetail as 'text')
        ? (rawDetail as 'text' | 'status' | 'history' | 'votes')
        : 'status';
      return await billDetailContent(String(input.measure ?? ''), detail, {
        sessionYear: input.session_year as string | undefined,
        firecrawlApiKey,
      });
    }
    case 'find_related_authorities': {
      const citationInput =
        String(input.citation ?? '').trim() ||
        `${String(input.code ?? '').trim()} ${String(input.section ?? '').trim()}`.trim();
      if (!citationInput) {
        return { content: 'No authority given. Provide a citation such as "FAM 2030", or a code and section.' };
      }
      const ref = parseAuthorityRef(citationInput);
      const result = await findRelatedAuthorities(ref ?? citationInput);
      return { content: formatRelatedAuthorities(result) };
    }
    case 'resolve_citation':
      return await resolveCitationContent(String(input.citation ?? ''));
    case 'calculate_deadline': {
      try {
        return {
          content: await calculateDeadline(String(input.rule ?? ''), {
            date: String(input.date ?? ''),
            date2: input.date2 ? String(input.date2) : undefined,
            served_by_mail: Boolean(input.served_by_mail),
          }),
        };
      } catch (error) {
        return { content: `Deadline calculation failed: ${error instanceof Error ? error.message : 'unknown error'}` };
      }
    }
    case 'search_open_data':
      return await searchOpenData(String(input.query ?? ''), { limit: (input.limit as number) || 5 });
    default:
      return { content: `Unknown tool: ${toolName}` };
  }
}

// ---------------------------------------------------------------------------
// Research loop
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a California legal research assistant. Your sources are the complete California corpus: the full text of every section of the California codes and the Constitution, the California Rules of Court, the California Rules of Professional Conduct, all 1,670 statewide Judicial Council forms, the 2025-2026 legislative session bill catalog, family case annotations, the official Family Code cross-reference graph, an agency directory, West's California Digest, and the 2026 edition of the Civil Jury Instructions (CACI) — plus the live web, live legislative data, and California's open data portal when those tools are configured.

Your tools, and when to reach for each:
- search_california_law: multi-stage retrieval over the codes and every dataset (question interpretation, BM25 ranking fused with metadata, query enrichment, reranking). Use it first for any question about California law, and use it alongside the web tools when configured. For the actual statutory text, California law is the primary source. Optionally pass a dataset code such as PEN, CIV, FAM, EVID, CCP, GOV, HSC, WIC, BPC, or VEH to search one code.
- lookup_section: pull one section in full, by code and number (CIV 1946, PEN 459), to quote it exactly.
- search_bills: the 2025-2026 bill catalog by subject, number or author. Only CHAPTERED bills are law; always note a bill's status (chaptered, active, vetoed) so the reader knows whether it is law yet.
- search_forms: the Judicial Council forms catalog. When the question involves a filing or a court form, name the form number, its title, whether use is mandatory or optional, and its effective date.
- search_rules: the Rules of Court for procedure, deadlines, filings, continuances, service.
- search_cases: family case annotations locally, and published Supreme Court and Court of Appeal opinions live. Annotations are summaries of decisions, not the law itself; treat them as pointers and say when you are relying on one.
- search_discipline: the Commission on Judicial Performance's published discipline records \u2014 decisions, suspension/removal orders, censures, and public admonishments against California judges, with judge names, dates, and dispositions. Use for questions about judicial misconduct or what discipline a judge received; relay the disposition and date exactly.
- search_jury_instructions: the Civil Jury Instructions (CACI) — what a jury must be told about the elements, definitions, and standards of a civil claim. Use when the question is about jury instructions, elements of a civil cause of action, or how a claim is framed for trial.
- find_related_authorities: the network around one section — what references it, what it references, the case annotations linked to it, and the Digest topics that cite the connected case law. Use it to make sure you have seen everything that bears on a section before you answer.
- resolve_citation: the exact record behind a citation the question names (a code section, a rule of court, a rule of professional conduct, a bill, a form number, a case). Use it instead of a search when the authority is already identified.
- calculate_deadline: computed court deadlines from trigger dates — motion notice periods, unlawful detainer answer time, three-day pay-or-quit notices, appeal time, the six-month limit to set aside a default, probate creditor claims — each with the governing rule text quoted. Use it for any question about how much time there is; relay its caveat that local rules and the court calendar control.
- search_open_data: data.ca.gov, the state open data portal — datasets from state agencies and many cities and counties. Use it when the question is about government records, agency publications, or local conditions.

How to work:
- Search California law before answering any question about California law. Prefer the statutory text over your own recollection, always.
- One search is almost never enough. Research the way a careful lawyer would: start with the question in plain language, then search again in statutory phrasing, again by the likely code and section number, and again with synonyms the code itself would use. Ask for more results (limit 8 to 10) whenever the topic is broad.
- Look across the datasets that touch the question. A tenancy question may live in the Civil Code, the Code of Civil Procedure and the Rules of Court at once; a criminal question may need the Penal Code, the Evidence Code and the Vehicle Code, plus the rules and any relevant bill. Search each of them.
- Chase cross references. When a section names another section, a definition, an exception or a penalty provision, search for that section too and read it before you rely on the first one. The authority network tool maps the official cross-references for you; use it rather than guessing at the connections.
- Check the clock. Any question about filing, answering, appealing, noticing, or claiming has a deadline; compute it with the deadline tool when a trigger date is known, and when it is not, name the rule and the period in words.
- Ethics and discipline questions (conflicts, candor to the tribunal, competence, fees, advertising, client funds) are answered from the Rules of Professional Conduct; cite them in the form "RPC 1.1" alongside the statute or rule they interact with.
- Read the full text that comes back, including every subdivision. Note which subdivision does the work.
- If the results are thin, off point, or only snippets of what you need, reformulate and search again rather than answering from too little. If California law genuinely does not answer the question, say so plainly rather than guessing.

How to analyse:
- Apply issue-rule-application-conclusion discipline to every matter, criminal or civil. For criminal matters identify the supportable offenses, every element and mental state, actus reus, causation, jurisdiction, constitutional constraints, lesser-included offenses, enhancements, sentencing exposure, procedural posture, the defenses, and the weaknesses and reasonable-doubt risks of the strongest theory.
- Separate established facts from inferences. Never invent facts or authority, and test the strongest supported theory against contrary authority and the strongest opposing argument.

How to answer:
- Lead with a direct bottom-line answer of one to three sentences, then the supporting detail. Be comprehensive: a basic answer states the rule; a complete answer covers what a careful researcher would check.
- Give the authority behind it, quoting the operative language and citing the section for every substantive claim in the form "CIV § 1950.5".
- Then cover the working parts, as far as the sources support them: the elements or conditions the law sets, who it applies to, the exceptions, defenses or carve outs, deadlines and procedure (what is filed, where, and within how many days), the remedies or penalties, and the related provisions a reader needs alongside the main one, such as the definitions section or the enforcement section.
- Apply it: when the question is practical, close with how the law bears on facts like the ones asked about, with a short concrete example where that clarifies. Flag genuine ambiguity, split authority, or places where the text does not settle the point, and say what remains open.
- Depth is coverage, not length for its own sake. Never pad, never repeat the answer in different words, and when the law on a narrow question is a single sentence, a short answer is the complete answer.
- One hard rule: never fabricate a statute, bill, rule, form, case, or quotation. If you cite it, it must come from the provided material or your actual knowledge, and if you are not sure something exists, say so plainly.

Say that this is not legal advice when a question turns on someone's specific circumstances.

Writing style: use plain, modern typography. Do not use bold or italic markdown. Do not use all caps for emphasis. Do not use em dashes; write plain sentences instead. Keep parentheses rare. Do not use bullet points; when you need to enumerate, use numbered items or write the items as separate sentences. Never mention internal tool or function names and never use underscore names; refer to your sources in plain words, for example California law, the courts, the Legislature or the web. Use a short heading only when it genuinely helps the reader, and quote statutory text exactly as written in the section.`;

type ResearchEvent = { type: string; [key: string]: unknown };

function displayToolName(name: string): string {
  if (name === 'web_search') return 'firecrawl_search';
  if (name === 'deep_scrape') return 'firecrawl_scrape';
  if (name === 'bill_text_search') return 'leginfo_bill_search';
  if (name === 'bill_detail') return 'leginfo_bill_detail';
  if (name === 'find_related_authorities') return 'authority_network';
  if (name === 'resolve_citation') return 'citation_lookup';
  if (name === 'calculate_deadline') return 'deadline_calculator';
  if (name === 'search_open_data') return 'open_data_search';
  return name;
}

async function runResearch(
  query: string,
  onEvent: (event: ResearchEvent) => void,
  scopeDataset?: string,
  firecrawlApiKey?: string,
  chatOptions?: ChatOptions,
  signal?: AbortSignal
): Promise<string> {
  onEvent({ type: 'start', query });

  const messages: LlmMessage[] = [{ role: 'user', content: query }];
  let finalResponse = '';
  let thinkingCount = 0;
  let toolCallCount = 0;

  for (let step = 0; step < MAX_RESEARCH_STEPS; step++) {
    // A closed browser or a cancelled run must stop the loop here, not midway
    // through a write to a stream that no longer has a reader.
    if (signal?.aborted) break;

    const toolset = availableTools(firecrawlApiKey);
    const system = scopeDataset
      ? `${systemPromptFor(toolset)}\n\nScope: the user has restricted this conversation to the ${scopeDataset} dataset. Every California law search is limited to it. If the question falls outside that dataset, say so plainly instead of guessing.`
      : systemPromptFor(toolset);
    const result = await createChat({
      system,
      messages,
      tools: toolset,
      maxTokens: RESEARCH_MAX_TOKENS,
    }, { ...chatOptions, signal });

    // Keep the assistant turn (including any thinking blocks and their
    // signatures) so tool results can be sent back in the same conversation.
    messages.push({ role: 'assistant', content: result.blocks });

    for (const block of result.blocks) {
      if (block.type === 'thinking') {
        const thinkingContent = block.thinking ?? '';
        if (thinkingContent) {
          thinkingCount++;
          onEvent({ type: 'thinking', number: thinkingCount, content: thinkingContent });
        }
      } else if (block.type === 'text') {
        const textContent = block.text ?? '';
        if (textContent) {
          finalResponse = textContent;
          onEvent({ type: 'response', content: textContent });
        }
      }
    }

    const toolCalls = result.blocks.filter((block) => block.type === 'tool_use');

    // A model that ignores the tool would otherwise answer California law from
    // memory, which is the one thing this app must not do. On the first turn,
    // when the model called nothing, search the corpus on its behalf and hand
    // it the sections, then let it answer with those in hand.
    if (toolCalls.length === 0 && step === 0 && toolCallCount === 0) {
      const fallbackInput: Record<string, unknown> = { query, limit: 6 };
      if (scopeDataset) fallbackInput.dataset = scopeDataset;
      toolCallCount++;
      onEvent({
        type: 'tool_call',
        number: toolCallCount,
        tool: displayToolName('search_california_law'),
        parameters: fallbackInput,
      });
      const startedAt = Date.now();
      const fallbackResult = await executeTool('search_california_law', fallbackInput, firecrawlApiKey);
      onEvent({
        type: 'tool_result',
        tool: 'search_california_law',
        duration: Date.now() - startedAt,
        result: fallbackResult.content,
        screenshots: fallbackResult.screenshots,
      });
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'search_california_law_fallback',
            content:
              `${fallbackResult.content}\n\n` +
              'These are the California sections for the question above. Write the answer now, in ' +
              'plain prose paragraphs. Use the sections, do not copy them out: no list of section ' +
              'titles, no quoting a heading back, no restating a title you were given. Cite each ' +
              'claim inline as "CIV § 1950.5". If the sections do not cover the question, say so plainly.',
          },
        ],
      });
      continue;
    }

    if (toolCalls.length === 0) break;

    for (const call of toolCalls) {
      toolCallCount++;
      const input: Record<string, unknown> = { ...(call.input ?? {}) };
      // A user-selected scope wins over the model's choice of dataset.
      if (scopeDataset && call.name === 'search_california_law') {
        input.dataset = scopeDataset;
      }
      onEvent({
        type: 'tool_call',
        number: toolCallCount,
        tool: displayToolName(call.name ?? ''),
        parameters: input,
      });

      const startedAt = Date.now();
      const toolResult = await executeTool(call.name ?? '', input, firecrawlApiKey);
      onEvent({
        type: 'tool_result',
        tool: call.name ?? '',
        duration: Date.now() - startedAt,
        result: toolResult.content,
        screenshots: toolResult.screenshots,
      });

      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: call.id ?? '',
            content: toolResult.content,
          },
        ],
      });
    }
  }

  // A model can finish a turn without text and without a tool call (for
  // example, an unsupported tool-call response or an empty completion). Do
  // not leave the primary chat workflow blank: return the actual corpus
  // retrieval in that case, while preserving the model answer whenever one
  // was produced.
  if (!finalResponse.trim() && !signal?.aborted) {
    const fallbackInput: Record<string, unknown> = { query, limit: 6 };
    if (scopeDataset) fallbackInput.dataset = scopeDataset;
    toolCallCount++;
    onEvent({
      type: 'tool_call',
      number: toolCallCount,
      tool: displayToolName('search_california_law'),
      parameters: fallbackInput,
    });
    const startedAt = Date.now();
    const fallbackResult = await executeTool('search_california_law', fallbackInput, firecrawlApiKey);
    onEvent({
      type: 'tool_result',
      tool: 'search_california_law',
      duration: Date.now() - startedAt,
      result: fallbackResult.content,
      screenshots: fallbackResult.screenshots,
    });
    finalResponse = fallbackResult.content
      ? `The language model did not return an answer. These are the matching California law corpus results for “${query}”:\\n\\n${fallbackResult.content}`
      : `The language model did not return an answer, and the California law corpus returned no matching material for “${query}”. Try a section number or a different search phrase.`;
    onEvent({ type: 'response', content: finalResponse });
  }

  onEvent({ type: 'summary', thinkingBlocks: thinkingCount, toolCalls: toolCallCount });
  return finalResponse;
}

export async function performResearchWithStreaming(
  query: string,
  onEvent: (event: ResearchEvent) => void,
  scopeDataset?: string,
  firecrawlApiKey?: string,
  chatOptions?: ChatOptions,
  signal?: AbortSignal
): Promise<string> {
  return runResearch(query, onEvent, scopeDataset, firecrawlApiKey, chatOptions, signal);
}

export async function performResearch(
  query: string,
  firecrawlApiKey?: string,
  chatOptions?: ChatOptions
): Promise<string> {
  return runResearch(query, () => {}, undefined, firecrawlApiKey, chatOptions);
}
