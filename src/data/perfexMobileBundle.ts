// ---------------------------------------------------------------------------
// Perfex CRM & Perfex SaaS Mobile App Bundle ($499 One-Time Source Code Deal)
// Configure Razorpay keys and hosted ZIP URLs via environment variables or here.
// ---------------------------------------------------------------------------

export interface BundleDeliverable {
  id: string;
  fileName: string;
  title: string;
  size: string;
  stack: string;
  description: string;
  /** Override via env var or direct signed/CDN URL in production */
  downloadUrl: string;
}

export interface AppModuleSpec {
  id: "customer" | "admin";
  badge: string;
  name: string;
  tagline: string;
  standaloneValueUsd: number;
  platforms: string[];
  accentColor: string;
  screens: { label: string; metric: string; detail: string }[];
  features: { title: string; body: string }[];
}

export const RAZORPAY_BUNDLE_CONFIG = {
  // Set PUBLIC_RAZORPAY_KEY_ID in your .env (e.g., rzp_live_xxxxxxxxxxxx)
  // When empty, checkout offers an interactive test-preview mode so you can verify the flow.
  keyId: import.meta.env.PUBLIC_RAZORPAY_KEY_ID ?? "",
  // Optional backend endpoints if you deploy SSR / serverless functions for order creation & HMAC verification:
  createOrderEndpoint: import.meta.env.PUBLIC_RAZORPAY_ORDER_ENDPOINT ?? "",
  verifyPaymentEndpoint: import.meta.env.PUBLIC_RAZORPAY_VERIFY_ENDPOINT ?? "",
  currency: "USD" as const,
  amountUsd: 499,
  amountSubunits: 49900, // $499.00 in cents for Razorpay
  regularPriceUsd: 998,
  discountPercent: 50,
  productName: "Perfex CRM & SaaS Mobile App Bundle (Customer + Admin)",
  productDescription:
    "Full Flutter Source Code (iOS & Android) + Perfex REST API & Multi-Tenant SaaS Connector — Lifetime License",
};

export const BUNDLE_DELIVERABLES: BundleDeliverable[] = [
  {
    id: "customer-app",
    fileName: "perfex-customer-app-flutter-v3.2.zip",
    title: "Perfex CRM Customer Mobile App",
    size: "48.4 MB",
    stack: "Flutter 3.x (Android & iOS)",
    description:
      "Complete white-label client portal app: invoices, online payments, support tickets, projects, contracts, proposals, and push alerts.",
    downloadUrl:
      import.meta.env.PUBLIC_DOWNLOAD_CUSTOMER_APP_URL ??
      "#download-customer-app",
  },
  {
    id: "admin-app",
    fileName: "perfex-admin-staff-app-flutter-v3.2.zip",
    title: "Perfex CRM Admin & Staff Mobile App",
    size: "52.1 MB",
    stack: "Flutter 3.x (Android & iOS)",
    description:
      "Full mobile command center for admins & staff: leads pipeline, tasks, timers, customers, estimates, expenses, and SaaS tenant switcher.",
    downloadUrl:
      import.meta.env.PUBLIC_DOWNLOAD_ADMIN_APP_URL ?? "#download-admin-app",
  },
  {
    id: "api-saas-bridge",
    fileName: "perfex-crm-saas-api-bridge-v3.2.zip",
    title: "Perfex CRM & Perfex SaaS REST API Module",
    size: "6.8 MB",
    stack: "PHP / CodeIgniter Perfex Module",
    description:
      "Drop-in Perfex module supporting both standard single-tenant Perfex CRM and Perfex CRM SaaS multi-tenant subdomain/DB routing.",
    downloadUrl:
      import.meta.env.PUBLIC_DOWNLOAD_API_BRIDGE_URL ?? "#download-api-bridge",
  },
  {
    id: "docs-kit",
    fileName: "perfex-mobile-setup-docs-postman.zip",
    title: "Build Guide, Store Publishing Kit & Postman",
    size: "12.5 MB",
    stack: "PDF + Markdown + Postman JSON",
    description:
      "Step-by-step white-labeling guide, Firebase push setup, Play Store / App Store release checklist, and complete API collection.",
    downloadUrl:
      import.meta.env.PUBLIC_DOWNLOAD_DOCS_URL ?? "#download-docs-kit",
  },
];

export const BUNDLE_ANCHOR_ITEMS = [
  {
    name: "Perfex CRM Customer App (Android & iOS Source)",
    tag: "Flutter 3.x",
    regularPrice: 399,
  },
  {
    name: "Perfex CRM Admin & Staff App (Android & iOS Source)",
    tag: "Flutter 3.x",
    regularPrice: 399,
  },
  {
    name: "Perfex CRM + Perfex SaaS Multi-Tenant REST API Module",
    tag: "Included",
    regularPrice: 199,
  },
  {
    name: "Firebase Push Notifications & Store Publishing Docs",
    tag: "Bonus",
    regularPrice: 0,
  },
];

export const APP_MODULES: AppModuleSpec[] = [
  {
    id: "customer",
    badge: "APP 01 • CLIENT PORTAL",
    name: "Perfex CRM Customer App",
    tagline:
      "Give every client a branded iOS & Android portal connected live to your Perfex CRM or Perfex SaaS tenant.",
    standaloneValueUsd: 399,
    platforms: ["Android APK / AAB", "iOS IPA", "Perfex CRM", "Perfex SaaS"],
    accentColor: "#38bdf8",
    screens: [
      {
        label: "Invoices & Pay",
        metric: "1-Tap Checkout",
        detail: "View PDF invoices, payment history & pay via Razorpay/Stripe",
      },
      {
        label: "Support Tickets",
        metric: "Live Replies",
        detail: "Open tickets, attach screenshots & receive push alerts",
      },
      {
        label: "Projects & Tasks",
        metric: "Real-Time %",
        detail: "Track milestones, files, comments & deliverables on mobile",
      },
      {
        label: "Proposals & Contracts",
        metric: "E-Sign Ready",
        detail: "Review estimates, accept proposals & sign contracts digitally",
      },
    ],
    features: [
      {
        title: "Invoices, Estimates & Online Payments",
        body: "Clients view overdue/paid balances, download PDFs, and pay invoices directly from mobile.",
      },
      {
        title: "Real-Time Support Ticket Desk",
        body: "Create tickets, upload attachments, filter by department/priority, and get instant Firebase push alerts.",
      },
      {
        title: "Project Milestones & File Sharing",
        body: "Live progress bars, task discussions, timesheet summaries, and secure project file downloads.",
      },
      {
        title: "Perfex SaaS White-Label Tenant Login",
        body: "Customers automatically resolve their SaaS workspace URL or company code with isolated tenant data.",
      },
      {
        title: "Proposals, Contracts & E-Signatures",
        body: "Approve estimates, decline or sign binding contracts straight from the smartphone screen.",
      },
      {
        title: "Multi-Language & Dark/Light Theme",
        body: "RTL ready with clean Material 3 & Cupertino adaptive components for global clients.",
      },
    ],
  },
  {
    id: "admin",
    badge: "APP 02 • ADMIN & STAFF",
    name: "Perfex CRM Admin & Staff App",
    tagline:
      "Run sales pipelines, tasks, staff timers, clients, and SaaS workspaces from anywhere without opening a laptop.",
    standaloneValueUsd: 399,
    platforms: ["Android APK / AAB", "iOS IPA", "Perfex CRM", "Perfex SaaS"],
    accentColor: "#a855f7",
    screens: [
      {
        label: "Lead Pipeline",
        metric: "Kanban & Calls",
        detail: "Swipe lead stages, 1-tap call/WhatsApp & log follow-up notes",
      },
      {
        label: "Staff Tasks & Timer",
        metric: "Live Tracking",
        detail: "Start/stop billable task timers & reassign team checklists",
      },
      {
        label: "Billing & Expenses",
        metric: "Instant Create",
        detail: "Create invoices, record payments & snap expense receipts",
      },
      {
        label: "SaaS Tenant Hub",
        metric: "Multi-Tenant",
        detail: "Switch workspaces or manage Perfex SaaS staff permissions",
      },
    ],
    features: [
      {
        title: "Sales Leads & Follow-Up Pipeline",
        body: "Capture leads, change statuses, assign staff, log call notes, and convert leads to customers in seconds.",
      },
      {
        title: "Project, Task & Billable Timer Control",
        body: "Manage project tasks, start/stop live staff timers, check deadlines, and post internal comments.",
      },
      {
        title: "On-the-Go Invoicing & Expense Capture",
        body: "Generate invoices, track receivables, and photograph expense receipts right into Perfex CRM.",
      },
      {
        title: "Role-Based Staff Permissions Sync",
        body: "Mirrors your exact Perfex CRM staff roles & permissions so every team member sees only what they should.",
      },
      {
        title: "Ticket Triage & Customer 360°",
        body: "Reply to urgent customer tickets, check client contacts, and review contract renewals on mobile.",
      },
      {
        title: "Perfex SaaS Super-Admin & Tenant Switching",
        body: "Works out of the box with single-install Perfex CRM and multi-tenant Perfex SaaS environments.",
      },
    ],
  },
];

export const COMPATIBILITY_MODES = [
  {
    mode: "Standard Perfex CRM",
    badge: "Single-Tenant",
    highlight: "For businesses & agencies running Perfex CRM on their own domain",
    points: [
      "Direct REST API v1/v2 module upload in Perfex Admin -> Modules",
      "Zero core Perfex file modifications — safe across Perfex updates",
      "Connects via HTTPS + JWT / API token authentication",
      "Instant brand logo, package ID, and color theme customization",
    ],
  },
  {
    mode: "Perfex CRM SaaS",
    badge: "Multi-Tenant SaaS",
    highlight: "For SaaS founders selling Perfex CRM as a subscription product",
    points: [
      "Automatic tenant slug / subdomain discovery at app login",
      "Tenant-isolated customer & admin sessions (zero cross-tenant leaks)",
      "Supports custom domain mapping & SaaS module database separation",
      "White-label once and serve unlimited SaaS subscribers from one app",
    ],
  },
];

export const BUNDLE_TESTIMONIALS = [
  {
    name: "Arjun Mehta",
    role: "Founder, CloudDesk CRM SaaS",
    rating: "5.0",
    quote:
      "We run Perfex CRM SaaS for 140+ SME clients. Buying the $499 Customer + Admin bundle saved us 4 months of Flutter engineering. Rebranded and live on Play Store in 5 days.",
  },
  {
    name: "Daniel Brooks",
    role: "Managing Director, Apex Digital UK",
    rating: "5.0",
    quote:
      "Getting full unencrypted source code for both apps plus the SaaS API bridge for a one-time $499 price is unbeatable. Our sales reps now update Perfex leads straight from client meetings.",
  },
  {
    name: "Nadia Al-Mansoor",
    role: "Operations Head, GulfServe IT",
    rating: "5.0",
    quote:
      "Paid via Razorpay and got the download links immediately. Clean Flutter code, well-structured state management, and support answered our Firebase setup question in 20 minutes.",
  },
];

export const BUNDLE_FAQS = [
  {
    q: "What exactly do I receive for the $499 one-time payment?",
    a: "You receive the complete, unencrypted Flutter source code for BOTH mobile apps (Perfex CRM Customer App + Perfex CRM Admin & Staff App) for Android and iOS, plus the Perfex CRM & Perfex SaaS REST API Bridge module, setup documentation, and Postman API collection.",
  },
  {
    q: "Does this work with both Standard Perfex CRM and Perfex CRM SaaS?",
    a: "Yes! Both apps include built-in support for standard single-tenant Perfex CRM installs as well as multi-tenant Perfex CRM SaaS setups (subdomain or workspace-code tenant resolution).",
  },
  {
    q: "How does instant download work after Razorpay payment?",
    a: "As soon as your $499 payment is authorized in the Razorpay checkout modal, the page verifies your transaction and unlocks the Instant Source Code Download Vault right on your screen with direct ZIP links and your license reference.",
  },
  {
    q: "Are there any recurring monthly fees or license renewals?",
    a: "No. $499 USD is a one-time payment for lifetime commercial usage of the source code. There are zero per-user fees, zero monthly royalties, and zero encrypted files.",
  },
  {
    q: "What payment methods does Razorpay accept for international & Indian buyers?",
    a: "Razorpay supports international Visa, Mastercard, and Amex credit/debit cards in USD, as well as UPI, NetBanking, Wallets, and domestic cards for Indian buyers.",
  },
  {
    q: "Can your team customize, white-label, or publish the apps to Play Store & App Store for me?",
    a: "Yes. You can build and publish yourself using our step-by-step documentation, or hire our Rakebig mobile squad as an optional add-on if you want turnkey white-labeling and store publishing.",
  },
];
