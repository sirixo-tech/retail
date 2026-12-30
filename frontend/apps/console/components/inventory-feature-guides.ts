export type InventoryGuidePageKey =
  | "dashboard"
  | "warehouses"
  | "items"
  | "stock"
  | "transfers"
  | "transfers-new"
  | "movements"
  | "counts"
  | "bins"
  | "expiry"
  | "reports"
  | "purchase-orders"
  | "damages"
  | "suppliers"
  | "opening-stock";

export interface GuideWorkflowStep {
  step: number;
  title: string;
  summary: string;
  tip?: string;
}

export interface GuideOptionItem {
  name: string;
  kind: "Button" | "Tab" | "Toggle" | "Modal" | "Filter" | "Column" | "Field" | "Banner" | "Action";
  description: string;
  permission?: string;
}

export interface GuideOptionGroup {
  groupTitle: string;
  iconKey:
    | "controls"
    | "filters"
    | "table"
    | "modal"
    | "actions"
    | "lifecycle"
    | "analytics"
    | "compliance";
  items: GuideOptionItem[];
}

export interface GuideConnectedFlow {
  direction: "upstream" | "downstream" | "parallel";
  title: string;
  href: string;
  description: string;
}

export interface GuideRbacEntry {
  role: string;
  access: string;
}

export interface InventoryFeatureGuide {
  key: InventoryGuidePageKey;
  category: string;
  title: string;
  subtitle: string;
  whyItExists: string;
  keyDistinction?: {
    heading: string;
    body: string;
  };
  whenToUse: string[];
  realWorldExample: {
    scenarioTitle: string;
    contextBadge: string;
    story: string;
    outcome: string;
  };
  steps: GuideWorkflowStep[];
  optionGroups: GuideOptionGroup[];
  connectedFlows: GuideConnectedFlow[];
  rbacSummary: GuideRbacEntry[];
  proTips?: string[];
}

export const INVENTORY_FEATURE_GUIDES: Record<InventoryGuidePageKey, InventoryFeatureGuide> = {
  /* =========================================================================
   * 1. INVENTORY DASHBOARD
   * ========================================================================= */
  dashboard: {
    key: "dashboard",
    category: "Executive Stock Command Center",
    title: "Inventory Dashboard",
    subtitle: "Real-time stock health, cost valuation, restock alerts, and smart PO suggestions per store or warehouse.",
    whyItExists:
      "Retail owners and store managers need a 10-second morning pulse across every store and warehouse without opening five separate spreadsheets. This screen combines live SKU counts, cost-price capital tied up in inventory, low/negative stock warnings, recent ledger activity, and shelf-life-aware reorder recommendations in one executive view.",
    keyDistinction: {
      heading: "Class 1 Perishable vs Class 2 Non-Food Reordering",
      body: "Smart Reorder Suggestions treat products differently by class: Class 1 Perishables (milk, curd, bread, produce) are automatically shelf-life safety-capped so you never over-order stock that will expire before selling, while Class 2 Non-Food items (detergents, cookware, packaged staples) reorder up to their configured Min/Max stock levels.",
    },
    whenToUse: [
      "Every morning before opening POS counters to catch low-stock and out-of-stock SKUs",
      "Before placing daily dairy/bakery or weekly FMCG purchase orders",
      "When reviewing total working capital (₹) invested per retail category",
      "When checking for negative stock balances that require physical reconciliation",
    ],
    realWorldExample: {
      scenarioTitle: "Morning Restock Check at Banjara Hills Supermarket",
      contextBadge: "Retail Store · Dairy & Staples",
      story:
        "At 8:00 AM, the store manager opens Inventory Dashboard and selects 'Banjara Hills Store'. The Low Stock KPI flags 14 SKUs. Under Smart Reorder Suggestions, 'Amul Gold Milk 1L' (Class 1 Perishable, 2-day shelf life) is shelf-life capped at 48 packs based on daily sales velocity instead of over-ordering 200 packs. Meanwhile, 'Tata Salt 1kg' (Class 2 Non-Food) recommends 120 packs up to Max Stock.",
      outcome:
        "With two clicks on 'Create Draft PO', both draft purchase orders are queued for the default vendors—preventing evening stockouts and eliminating dairy spoilage.",
    },
    steps: [
      {
        step: 1,
        title: "Choose Your Store or Warehouse",
        summary: "Use the location switcher pill under the title to focus the entire dashboard on one retail store, dark store, or central warehouse.",
        tip: "Check your Central Warehouse first, then each retail branch.",
      },
      {
        step: 2,
        title: "Scan the 5 KPI Cards",
        summary: "Inspect Active SKUs, Low Stock, Out of Stock (including negative balances), total Stock Value (₹ at unit cost), and total Locations.",
      },
      {
        step: 3,
        title: "Review Stock Health & Category Valuation Charts",
        summary: "Use the donut chart to see the ratio of healthy vs at-risk items, and the horizontal bar chart to spot which retail categories hold the most working capital.",
      },
      {
        step: 4,
        title: "Inspect Needs Restocking & Recent Movements",
        summary: "Review urgent items below their reorder threshold alongside the latest 6 stock-ledger movements for immediate operational context.",
      },
      {
        step: 5,
        title: "Act on Smart Reorder Suggestions",
        summary: "Filter by Class 1 Perishable or Class 2 Non-Food, pick a fallback Default Vendor for unassigned items, and click 'Create Draft PO' to launch procurement instantly.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header & Location Controls",
        iconKey: "controls",
        items: [
          {
            name: "Location Switcher Dropdown",
            kind: "Filter",
            description: "Switches all 5 KPIs, charts, restock lists, recent movements, and smart reorder suggestions to the selected Store or Warehouse.",
          },
          {
            name: "Refresh",
            kind: "Button",
            description: "Fetches the latest live stock balances, movement ledger rows, and smart reorder calculations from the server.",
          },
          {
            name: "Manage Stock",
            kind: "Button",
            description: "Opens the full live Stock screen (/stock) where you can filter all SKUs and apply audited stock adjustments.",
          },
        ],
      },
      {
        groupTitle: "5 KPI Summary Cards & Analytics Charts",
        iconKey: "analytics",
        items: [
          {
            name: "Items (SKUs)",
            kind: "Column",
            description: "Total catalog SKUs currently assigned and tracked at the selected location.",
          },
          {
            name: "Low Stock",
            kind: "Column",
            description: "Count of SKUs with positive stock at or below their configured Reorder Point.",
          },
          {
            name: "Out of Stock / Negative Alert",
            kind: "Column",
            description: "Count of SKUs at zero or negative on-hand. Shows a red 'negative — reconcile' warning whenever negative balances exist.",
          },
          {
            name: "Stock Value (₹)",
            kind: "Column",
            description: "Total inventory value calculated at unit cost price (not MRP). Notes if any SKUs are missing unit cost.",
          },
          {
            name: "Locations",
            kind: "Column",
            description: "Total count of retail stores, dark stores, warehouses, and backrooms active in your organization.",
          },
          {
            name: "Stock Health Distribution Chart",
            kind: "Column",
            description: "Interactive donut chart showing Healthy, Low Stock, and Out-of-Stock SKU proportions.",
          },
          {
            name: "Stock Valuation by Category Chart",
            kind: "Column",
            description: "Ranks top retail categories by cost-price inventory value (₹) so you can spot overstocked departments.",
          },
        ],
      },
      {
        groupTitle: "Operational Feeds & Smart Reorder Suggestions",
        iconKey: "actions",
        items: [
          {
            name: "Needs Restocking Panel + View All",
            kind: "Action",
            description: "Lists the most urgent low/out/negative SKUs with current on-hand vs reorder point and jumps directly to /stock.",
          },
          {
            name: "Recent Movements Panel + View All",
            kind: "Action",
            description: "Shows the latest 6 stock-in/out ledger events (Sales, GRN, Transfers, Adjustments) and links to /inventory/movements.",
          },
          {
            name: "Classification Filter (All / Perishable Class 1 / Non-Food Class 2)",
            kind: "Filter",
            description: "Filters Smart Reorder Suggestions between shelf-life-capped perishables and Min/Max-capped non-food staples.",
          },
          {
            name: "Default Vendor Selector",
            kind: "Filter",
            description: "Supplies a fallback supplier when creating a Draft PO for an SKU that does not yet have a preferred vendor assigned.",
          },
          {
            name: "Create Draft PO",
            kind: "Button",
            description: "1-click action that creates a pre-filled Draft Purchase Order with the recommended quantity and estimated unit cost.",
            permission: "Owner / Procurement Manager / Inventory Manager",
          },
          {
            name: "Bottom Quick Navigation Cards",
            kind: "Action",
            description: "Direct shortcuts to Warehouses, Cycle Counts, Bins & Putaway, Stock, Movements, and Purchase Orders.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Opening Stock Import",
        href: "/products/opening",
        description: "Populates initial SKU balances and unit costs that power dashboard valuation.",
      },
      {
        direction: "downstream",
        title: "Purchase Orders & RFQs",
        href: "/inventory/purchase-orders",
        description: "Draft POs generated from Smart Reorder Suggestions land here for supplier dispatch.",
      },
      {
        direction: "downstream",
        title: "Live Stock & Adjustments",
        href: "/stock",
        description: "Investigate low/negative stock rows and post adjustments or update reorder levels.",
      },
      {
        direction: "downstream",
        title: "Inventory Analytics Reports",
        href: "/inventory/reports",
        description: "Deep-dive into 7 analytical modules including COGS, turnover, waste, and forecasting.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Full visibility across all locations, cost valuation, and 1-click Draft PO creation." },
      { role: "Store / Warehouse Manager", access: "Full visibility for assigned locations; can inspect alerts and trigger reorder Draft POs." },
      { role: "Inventory Staff", access: "View stock health and restock alerts for assigned locations; cost valuation may be restricted." },
    ],
  },

  /* =========================================================================
   * 2. WAREHOUSES & LOCATIONS
   * ========================================================================= */
  warehouses: {
    key: "warehouses",
    category: "Network & Fulfillment Infrastructure",
    title: "Warehouses & Storage Hubs",
    subtitle: "Configure standalone warehouses, dark stores, private in-store backrooms, store links, departments, and quick restock.",
    whyItExists:
      "Modern retail chains operate more than one kind of storage facility: central distribution hubs that supply multiple stores, rapid dark stores that fulfill online orders directly, and private backroom stockrooms tucked behind a single retail shop. This module models every location type accurately so online routing, POS billing, and internal replenishment stay cleanly isolated.",
    keyDistinction: {
      heading: "4 Location Types & Online Routing Isolation",
      body: "1) Retail Store: walk-in POS floor + optional online fulfillment. 2) Standalone / Central Warehouse: bulk hub linked to 1 or more retail stores for stock transfers. 3) Dark Store: delivery-only fulfillment hub accepting online orders by GPS radius/pincodes. 4) In-Store Backroom (in_store_hub): private reserve stockroom strictly linked to ONE retail store—never exposed directly to online storefronts; it feeds its parent store floor via Quick Restock.",
    },
    whenToUse: [
      "When onboarding a new regional warehouse, dark store, or backroom stockroom",
      "When linking a central warehouse to specific retail branches or setting transfer auto-approval",
      "When organizing fulfillment departments (Cold Storage, Fresh Produce, Dry Grocery) and routing categories/printers",
      "When moving reserve crates from an in-store backroom onto the retail POS floor via Quick Restock",
    ],
    realWorldExample: {
      scenarioTitle: "Hyderabad Central Warehouse + Jubilee Hills In-Store Backroom",
      contextBadge: "Multi-Branch Network · Hub & Spoke",
      story:
        "A supermarket chain creates 'Hyderabad Central DC' (Standalone Warehouse) linked to 4 retail branches with Transfer Auto-Approve ON, plus a 'Jubilee Hills Backroom' (in_store_hub) linked strictly to Jubilee Hills Store. Because the backroom has 'Accepts Online Orders' locked OFF, online orders never split-pick from the backroom—while floor staff click 'Quick Restock' whenever Aisle 3 runs low on cooking oil.",
      outcome:
        "Zero online order fulfillment errors, instant backroom-to-floor replenishment, and separate cold-chain vs dry-grocery dispatch departments with dedicated thermal pick-slip printers.",
    },
    steps: [
      {
        step: 1,
        title: "Choose Warehouse Type & Identity",
        summary: "Click 'Create Warehouse', pick Standalone Hub (warehouse/dark store) or In-Store Backroom (in_store_hub), and enter Name, Code, Legal Entity, and Manager.",
      },
      {
        step: 2,
        title: "Link Retail Stores & Set Routing Rules",
        summary: "Link a Standalone Hub to the retail stores it serves (or link an In-Store Backroom to its single parent store). Configure Online Order Eligibility and Transfer Auto-Approval.",
      },
      {
        step: 3,
        title: "Pin GPS Coverage & Operating Shifts",
        summary: "Set address, map pin, delivery radius (km), serviceable pincodes, and shift hours (e.g. 07:00–22:00 or 24 Hours) for online fulfillment hubs.",
      },
      {
        step: 4,
        title: "Configure Departments, Category Routing & Printers",
        summary: "Open any warehouse card to manage departments (Main Dispatch, Cold Storage, Fresh Produce), map product categories/SKU overrides, and assign primary/backup slip printers.",
      },
      {
        step: 5,
        title: "Use Quick Restock & Operational Checklists",
        summary: "For In-Store Backrooms, use 'Quick Restock' to push reserve stock directly to the linked POS floor, and monitor warehouse readiness checklists.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Directory & Creation Controls",
        iconKey: "controls",
        items: [
          {
            name: "Create Warehouse",
            kind: "Button",
            description: "Launches the Warehouse Form Studio (/inventory/warehouses/new) to create a Standalone Hub, Dark Store, or In-Store Backroom.",
            permission: "Owner / Admin",
          },
          {
            name: "Ownership Filter Tabs (All / Standalone / In-Store Backrooms)",
            kind: "Tab",
            description: "Quickly filters the directory between central distribution warehouses and store-attached private backrooms.",
          },
          {
            name: "Header KPI Chips",
            kind: "Column",
            description: "Displays Total Warehouses, In-Store Backrooms, Standalone Warehouses, and total active Departments.",
          },
          {
            name: "Warehouse Card Actions (Open Workspace / View Inventory / Edit / Delete)",
            kind: "Action",
            description: "Open department & routing workspace, jump straight to that warehouse's SKU inventory (/inventory/warehouses/[id]), edit settings, or safely delete an unused hub.",
            permission: "Owner / Admin for Edit & Delete",
          },
        ],
      },
      {
        groupTitle: "Warehouse Form Studio Settings",
        iconKey: "modal",
        items: [
          {
            name: "Warehouse Type Switch (Standalone Hub vs In-Store Backroom)",
            kind: "Toggle",
            description: "Standalone Hubs can serve multiple stores and optionally fulfill online orders; In-Store Backrooms bind 1-to-1 to a single parent store and stay hidden from online checkout.",
          },
          {
            name: "Linked Stores Picker",
            kind: "Field",
            description: "Defines which retail stores this hub supplies and prioritizes replenishment routing.",
          },
          {
            name: "Accepts Online Orders Toggle",
            kind: "Toggle",
            description: "Turns a standalone warehouse into an online-fulfilling Dark Store using its GPS radius, pincodes, and max concurrent orders.",
          },
          {
            name: "Auto-Approve Transfers Toggle",
            kind: "Toggle",
            description: "Allows stock transfers originating from or targeting this warehouse to skip manual approval queues when trusted.",
          },
          {
            name: "GPS Pin Map, Service Radius & Pincodes",
            kind: "Field",
            description: "Pinpoints exact warehouse coordinates for fleet routing and customer online delivery eligibility.",
          },
          {
            name: "Shift Presets & Operating Hours",
            kind: "Field",
            description: "Sets open/close shift windows (Standard 07:00–22:00, Daytime, or 24 Hours) and auto-calculates shift duration.",
          },
        ],
      },
      {
        groupTitle: "Warehouse Workspace & Backroom Tools",
        iconKey: "actions",
        items: [
          {
            name: "Departments & Counter Management",
            kind: "Tab",
            description: "Create zone-specific picking departments (Cold Storage, Fresh Produce, Dry Grocery, Electronics) with POS/Online acceptance toggles.",
          },
          {
            name: "Category & Product Routing",
            kind: "Action",
            description: "Assign whole categories or individual SKU overrides to a specific department so pick tickets print at the right zone.",
          },
          {
            name: "Printer Assignment & Readiness Checklists",
            kind: "Action",
            description: "Attach primary and backup thermal printers per department and review checklist gaps before going live.",
          },
          {
            name: "Quick Restock (In-Store Backroom → Linked POS Floor)",
            kind: "Button",
            description: "Appears on In-Store Backrooms to rapidly move reserve cartons to the linked store's active selling floor in one guided modal.",
            permission: "Store Manager / Inventory Staff",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "downstream",
        title: "Inventory Items (Per-Location Catalog)",
        href: "/inventory/items",
        description: "Assign catalog SKUs, set unit costs, and configure reorder thresholds for each warehouse.",
      },
      {
        direction: "downstream",
        title: "Racks & Storage Bins",
        href: "/inventory/bins",
        description: "Map physical zones, aisles, racks, and shelves inside each warehouse.",
      },
      {
        direction: "downstream",
        title: "Stock Transfers",
        href: "/inventory/transfers",
        description: "Move inventory from central warehouses to linked retail stores.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Create, edit, delete warehouses, configure online routing, store links, and departments." },
      { role: "Warehouse / Store Manager", access: "Manage assigned warehouse departments, checklists, printers, and trigger Quick Restock." },
      { role: "Inventory Staff", access: "View assigned warehouses, execute Quick Restock, and view warehouse inventory." },
    ],
  },

  /* =========================================================================
   * 3. INVENTORY ITEMS (PER-LOCATION CATALOG & COSTING)
   * ========================================================================= */
  items: {
    key: "items",
    category: "Location Catalog & Cost Metadata",
    title: "Inventory Items",
    subtitle: "Assign products to a warehouse or store, edit unit cost & reorder thresholds, toggle active status, and inspect item activity.",
    whyItExists:
      "Your company may carry 5,000 products in the master catalog, but a specific warehouse or small neighborhood store might only stock 1,200 of them—with different reorder points, preferred suppliers, and local unit costs. Inventory Items is the location-specific catalog manager where you control WHICH products belong in a location and HOW they are costed and reordered.",
    keyDistinction: {
      heading: "Inventory Items vs Live Stock Screen",
      body: "Use Inventory Items to manage catalog setup at a location (assigning existing SKUs, quick-creating new products, editing unit cost, reorder point, preferred supplier, notes, and Active/Inactive status). Use the Live Stock screen (/stock) for day-to-day quantity adjustments (waste, physical counts, manual receipts).",
    },
    whenToUse: [
      "When onboarding a new warehouse and assigning SKUs from your master catalog",
      "When creating a new SKU on the spot without leaving the warehouse workspace",
      "When updating a product's unit cost price, preferred vendor, or reorder threshold for one location",
      "When checking a single item's complete movement history and last received date via the Activity drawer",
    ],
    realWorldExample: {
      scenarioTitle: "Setting Up a New Dark Store Catalog in 5 Minutes",
      contextBadge: "Dark Store Launch · Cost & Reorder Setup",
      story:
        "Before launching 'Madhapur Dark Store', the catalog lead selects it in the Grouped Location Switcher, clicks 'Add item', and assigns 40 fast-moving grocery SKUs from the Master Catalog (plus quick-creates a local bakery SKU). They set 'Aashirvaad Atta 5kg' cost to ₹248, reorder point to 30 bags, and link ITC Distributors as preferred vendor.",
      outcome:
        "Madhapur Dark Store now has accurate cost valuation, automatic reorder triggers, and ready-to-receive PO line defaults.",
    },
    steps: [
      {
        step: 1,
        title: "Pick the Target Location",
        summary: "Use the Grouped Location Switcher (Retail Stores, Dark Stores & Warehouses, In-Store Backrooms) to choose which facility's items you are managing.",
      },
      {
        step: 2,
        title: "Add or Assign Products",
        summary: "Click 'Add item' and choose either 'Assign Existing Product' (links an SKU from your Master Catalog without duplicating it) or 'Quick-Create Product' (creates a brand-new SKU + assigns it immediately).",
      },
      {
        step: 3,
        title: "Configure Costing, Reorder Point & Preferred Supplier",
        summary: "Click the Edit pencil on any row to update Unit Cost (₹), Reorder Point, Preferred Supplier, and location notes via the inventory metadata editor.",
      },
      {
        step: 4,
        title: "Manage Active / Inactive Availability",
        summary: "Deactivate seasonal or discontinued items at a specific branch without deleting historical ledger records or affecting other branches.",
      },
      {
        step: 5,
        title: "Inspect Item Activity & Deep-Links",
        summary: "Click the Activity / History icon on any SKU to view on-hand balance, total cost value, last received timestamp, and recent movements, or jump directly to the full Stock Movements ledger.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header Actions & More Menu",
        iconKey: "controls",
        items: [
          {
            name: "Add item",
            kind: "Button",
            description: "Opens the dual-mode Add Item modal: 'Assign Existing Product' from the tenant master catalog or 'Quick-Create Product' to define a brand-new SKU.",
            permission: "Owner / Catalog Manager / Warehouse Manager",
          },
          {
            name: "Transfer to Store",
            kind: "Button",
            description: "Jumps directly to Stock Transfers (/inventory/transfers) to move stock from this warehouse to retail stores.",
          },
          {
            name: "More Menu (Store Display / Warehouse Printers / Open Stock)",
            kind: "Action",
            description: "Opens the live Store Display board in a new tab, configures thermal printers for this location, or opens the Live Stock adjustment screen.",
          },
        ],
      },
      {
        groupTitle: "Location Switcher & Filters",
        iconKey: "filters",
        items: [
          {
            name: "Grouped Location Switcher",
            kind: "Filter",
            description: "Switches between Retail Stores, Dark Stores & Warehouses, and In-Store Backrooms (hidden when locked inside /inventory/warehouses/[id]).",
          },
          {
            name: "Search & Status Filter Pills",
            kind: "Filter",
            description: "Instant search by product name or SKU, plus status filters for All, Active, Low/Out, Negative, or Inactive items.",
          },
        ],
      },
      {
        groupTitle: "Row Actions & Metadata Modals",
        iconKey: "modal",
        items: [
          {
            name: "Edit Metadata (PATCH inventory-meta)",
            kind: "Modal",
            description: "Updates Unit Cost (₹), Reorder Point, Preferred Supplier, Status (Active/Inactive), and internal warehouse notes without altering physical stock qty.",
            permission: "Owner / Warehouse Manager",
          },
          {
            name: "Item Activity Drawer",
            kind: "Modal",
            description: "Shows live On-Hand, Cost Value, Last Received Date, Total Movements, and a deep-link to the full filtered Stock Movements ledger.",
          },
          {
            name: "Active / Inactive Status Toggle",
            kind: "Toggle",
            description: "Marks an SKU active or inactive at this location while preserving all historical audit entries.",
          },
          {
            name: "Archive / Remove from Location",
            kind: "Action",
            description: "Unassigns an SKU from the location when no longer stocked there (guarded against active stock balances).",
            permission: "Owner / Admin",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Warehouses & Storage Hubs",
        href: "/inventory/warehouses",
        description: "Locations must be created here before assigning catalog items to them.",
      },
      {
        direction: "downstream",
        title: "Opening Stock Excel Importer",
        href: "/products/opening",
        description: "Once SKUs exist, load initial Day-1 stock balances in bulk via Excel.",
      },
      {
        direction: "downstream",
        title: "Live Stock & Adjustments",
        href: "/stock",
        description: "Adjust quantities, record waste, and monitor live on-hand/reserved balances.",
      },
      {
        direction: "downstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Inspect every historical movement for any item via the Activity deep-link.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Assign/create items, edit costing & reorder thresholds, toggle status, and remove items across all locations." },
      { role: "Warehouse / Store Manager", access: "Assign products, update reorder points, view activity, and manage items for assigned locations." },
      { role: "Inventory Clerk", access: "Read-only catalog & activity lookup for assigned locations." },
    ],
  },

  /* =========================================================================
   * 4. LIVE STOCK & AUDITED ADJUSTMENTS
   * ========================================================================= */
  stock: {
    key: "stock",
    category: "Live Balances & Audited Adjustments",
    title: "Stock (On-Hand Balances & Adjustments)",
    subtitle: "Inspect live On-Hand, Reserved, Available, and In-Transit quantities across every location and post audited stock updates.",
    whyItExists:
      "Every sale at POS, online checkout, goods receipt, and transfer updates your live inventory balance in real time. The Stock screen is your single source of truth for what is physically available right now—and provides a strictly audited 'Update Stock' modal whenever floor staff must record sudden breakage, correct a single item's count, or update a reorder threshold.",
    keyDistinction: {
      heading: "On-Hand vs Reserved vs Available vs In-Transit",
      body: "On-Hand is total physical units in the store/warehouse. Reserved is units already locked for active online orders or pending outbound transfers. Available = On-Hand − Reserved (what can still be sold safely). In-Transit is incoming stock already dispatched from another location on its way to you.",
    },
    whenToUse: [
      "When checking exact real-time stock of any SKU across Retail Stores, Dark Stores, or Backrooms",
      "When a bottle breaks on the shop floor and you need to log immediate Waste / Damage",
      "When adjusting a single SKU's Reorder Level or correcting a quick spot-count",
      "When exporting a CSV snapshot of current stock & valuation for accounting",
    ],
    realWorldExample: {
      scenarioTitle: "Broken Glass Jar on Aisle 2 + Batch Sync",
      contextBadge: "Retail Store · Real-Time Shrinkage Control",
      story:
        "A shopper accidentally drops 2 jars of 'Kissan Mixed Fruit Jam 500g'. The supervisor opens Stock, searches 'Kissan', clicks 'Update Stock', chooses 'Waste / Damage', enters Qty Removed = 2, selects Batch #BT-2026-08 (so FEFO batch balance stays synced), picks Reason Category 'Damaged', and types 'Dropped in Aisle 2 during peak hour'.",
      outcome:
        "Both store on-hand and Batch #BT-2026-08 drop by 2 immediately, an immutable movement voucher is logged with the supervisor's name, and the Waste Analytics report accurately reflects the exact cost loss.",
    },
    steps: [
      {
        step: 1,
        title: "Select Your Active Location",
        summary: "Use the Grouped Location Switcher (Retail Stores, Dark Stores & Warehouses, In-Store Backrooms) to pick the branch you are inspecting.",
      },
      {
        step: 2,
        title: "Filter by Status, Category, Sort, or Search",
        summary: "Filter by In Stock, Low Stock, Out of Stock, or Negative tabs; narrow by Category; sort by Name, Lowest Qty, Highest Qty, or Highest Value (₹).",
      },
      {
        step: 3,
        title: "Review Live Columns (On-Hand, Reserved, Available, Value)",
        summary: "Check stock health badges, stock valuation (₹), and click 'History' on any SKU to view its complete immutable ledger.",
      },
      {
        step: 4,
        title: "Post an Audited Update via 'Update Stock'",
        summary: "Click 'Update Stock' on a row, pick Waste/Damage, Count, or Manual Receive (Owner/Manager only), optionally link an active Batch #, choose a Reason Category, enter a mandatory audit note, and save.",
        tip: "For auditing 10+ SKUs together, use Cycle Counts (/inventory/counts) instead of updating rows one by one.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header & Location Switcher",
        iconKey: "controls",
        items: [
          {
            name: "Header KPI Chips",
            kind: "Column",
            description: "Live totals for SKUs, Units, In Stock, Low Stock, Out of Stock, Negative count, and total Cost Value (₹).",
          },
          {
            name: "Export CSV",
            kind: "Button",
            description: "Downloads the currently filtered stock view (SKU, balances, reorder level, unit cost, value) as a CSV spreadsheet.",
          },
          {
            name: "Stock Transfer",
            kind: "Button",
            description: "Navigates directly to /inventory/transfers to replenish this location or send stock elsewhere.",
          },
          {
            name: "Grouped Location Switcher",
            kind: "Filter",
            description: "Groups every facility cleanly into Retail Stores (green), Dark Stores & Warehouses (purple), and In-Store Backrooms (amber) with linked-store badges.",
          },
          {
            name: "Open Warehouse Inventory Shortcut",
            kind: "Button",
            description: "Appears when viewing a Warehouse location to jump directly to its catalog & costing page.",
          },
        ],
      },
      {
        groupTitle: "Filters, Sorting & Table Columns",
        iconKey: "table",
        items: [
          {
            name: "Status Filter Tabs (All / In Stock / Low Stock / Out of Stock / Negative)",
            kind: "Tab",
            description: "One-click server-backed filters to isolate healthy stock, reorder alerts, zero stock, or negative balances needing reconciliation.",
          },
          {
            name: "Category Dropdown, Sort Menu & Live Search",
            kind: "Filter",
            description: "Filter by product category, sort by Name A–Z, Qty Low→High, Qty High→Low, or Value High→Low, and search by name or SKU.",
          },
          {
            name: "Value (₹) Column",
            kind: "Column",
            description: "Displays current on-hand stock multiplied by unit cost price for each SKU.",
          },
          {
            name: "History Link",
            kind: "Action",
            description: "Opens /inventory/movements pre-filtered to that exact SKU and location so you can trace every change.",
          },
        ],
      },
      {
        groupTitle: "Inside the 'Update Stock' Modal (Every Control Explained)",
        iconKey: "modal",
        items: [
          {
            name: "Waste / Damage Mode",
            kind: "Tab",
            description: "Subtracts spoiled, broken, expired, stolen, or internal-use stock from On-Hand. Allowed reasons: Damaged, Expired, Lost/Missing, Theft/Shrinkage, Internal Use, Other.",
          },
          {
            name: "Count Mode",
            kind: "Tab",
            description: "Sets On-Hand to the exact physical quantity counted on the shelf. Automatically blocked from going below Reserved stock so active customer orders aren't broken.",
          },
          {
            name: "Manual Receive Mode (Owner/Manager-Only Guard)",
            kind: "Tab",
            description: "Adds stock manually for audited exceptions (e.g., found stock or offline invoice correction). Hidden and server-blocked unless the user holds manual-receive permission; normal stock must enter via Purchase Order GRN.",
            permission: "Owner / Store or Warehouse Manager only",
          },
          {
            name: "Reorder Level Field",
            kind: "Field",
            description: "Optionally updates the item's minimum threshold right inside the same modal—can even be saved with zero quantity change.",
          },
          {
            name: "Batch # Sync Dropdown",
            kind: "Field",
            description: "When active tracked batches exist for the SKU, lets you pick the exact Batch # (showing expiry & qty remaining) so batch FEFO inventory updates atomically alongside store stock.",
          },
          {
            name: "Reason Category Dropdown",
            kind: "Field",
            description: "Structured audit classification (Damaged, Expired, Lost/Missing, Theft/Shrinkage, Physical Count Correction, Found Stock, Manual Audited Receipt, etc.) that powers Waste & Shrinkage reports.",
          },
          {
            name: "Reason / Note (Mandatory)",
            kind: "Field",
            description: "Required short explanation (or invoice reference for Manual Receive) permanently recorded on the immutable stock ledger voucher.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Purchase Orders & GRN",
        href: "/inventory/purchase-orders",
        description: "Primary way new vendor stock enters your live balances.",
      },
      {
        direction: "parallel",
        title: "Cycle Counts & Stock Audit",
        href: "/inventory/counts",
        description: "Use for bulk blind shelf counts across categories or aisles instead of single-SKU updates.",
      },
      {
        direction: "downstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Every Update Stock save immediately writes an immutable ledger entry here.",
      },
      {
        direction: "downstream",
        title: "Batch & Expiry Control",
        href: "/inventory/expiry",
        description: "Batch-synced adjustments keep expiry lot balances perfectly aligned.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Full access to Waste/Damage, Count, Manual Receive (+qty), Reorder Level edits, and CSV export across all locations." },
      { role: "Store / Warehouse Manager", access: "Waste/Damage, Count, Manual Receive (if granted), and Reorder Level edits for assigned locations." },
      { role: "Inventory Staff / Cashier", access: "View stock and log Waste/Damage or negative Count corrections; positive Manual Receive is strictly restricted." },
    ],
  },

  /* =========================================================================
   * 5. STOCK TRANSFERS (LIST & DETAIL LIFECYCLE)
   * ========================================================================= */
  transfers: {
    key: "transfers",
    category: "Inter-Branch Logistics & Fleet Dispatch",
    title: "Stock Transfers & Challan Tracking",
    subtitle: "Orchestrate Warehouse → Store restocks, Store → Store rebalances, and Warehouse → Warehouse moves with approvals, live GPS fleet trips, E-Way bills, and verified receiving.",
    whyItExists:
      "Moving cartons from your central warehouse to retail branches—or rebalancing slow stock between two stores—must NEVER be done via manual stock subtractions and additions, which break audit trails and hide stock lost in transit. Stock Transfers enforce a strict 6-stage lifecycle with in-transit accounting, printable GST Delivery Challans, optional E-Way Bill compliance, live GPS fleet tracking, and discrepancy resolution.",
    keyDistinction: {
      heading: "Stock Transfer vs Purchase Order",
      body: "Use Stock Transfers for internal stock movement between YOUR OWN locations (same organization, no supplier invoice, uses Delivery Challan & E-Way Bill ≥ ₹50,000). Use Purchase Orders when buying stock from an external vendor.",
    },
    whenToUse: [
      "Daily or weekly replenishment from your Central Warehouse / Dark Store to Retail Stores",
      "Rebalancing excess stock from one retail store to a high-demand neighboring branch",
      "Returning unsold seasonal goods from a retail branch back to the Central Warehouse (Reverse Return)",
      "Tracking dispatched trucks live on GPS via Fleet Dispatch and verifying partial/damaged receipts at destination",
    ],
    realWorldExample: {
      scenarioTitle: "Hyderabad Central Warehouse → Madhapur Store (₹72,000 Consignment)",
      contextBadge: "Replenishment · Fleet GPS + E-Way Bill",
      story:
        "Hyderabad Central DC dispatches 18 grocery SKUs worth ₹72,400 to Madhapur Store using in-house van TS09-UB-4412 (Driver Ramesh) with 'Create Tracked Fleet Trip' enabled. Because the consignment exceeds ₹50,000, the Transfer Detail page shows the E-Way Bill compliance banner; the dispatcher downloads the NIC E-Way Bill JSON, uploads it on ewaybillgst.gov.in, saves the 12-digit EWB No., and prints the Delivery Challan PDF. At Madhapur, 1 carton of biscuits arrives crushed—the receiver logs Partial/Damaged qty cleanly.",
      outcome:
        "Live GPS tracking stays synced with the driver app, GST E-Way compliance is documented, and the 1 damaged carton opens a clean discrepancy resolution workflow instead of silently vanishing.",
    },
    steps: [
      {
        step: 1,
        title: "Create or Submit Transfer Request",
        summary: "Click 'New Transfer' (/inventory/transfers/new) to choose source, destination, items, batches, and fleet logistics—save as Draft or Submit immediately.",
      },
      {
        step: 2,
        title: "Approve (or Auto-Approve)",
        summary: "Pending requests appear under 'Awaiting Approval'. Managers approve or adjust quantities—or trusted warehouses with Auto-Approve skip straight to Approved.",
      },
      {
        step: 3,
        title: "Pick, Attach Fleet / E-Way Bill & Dispatch",
        summary: "Warehouse staff pick items from listed bin locations, link an in-house Fleet Vehicle + Driver (with live GPS Fleet Trip) or External Carrier, record a 12-digit E-Way Bill if value ≥ ₹50,000, and mark Dispatched (stock enters In-Transit).",
      },
      {
        step: 4,
        title: "Track Live & Print Delivery Challan",
        summary: "Monitor status updates in real time via live SSE streaming, open the Linked Fleet Trip on the Live Map (/fleet), and print the Stock Transfer Challan PDF.",
      },
      {
        step: 5,
        title: "Verify Receipt (Full, Partial, or Discrepancy Resolution)",
        summary: "The receiving store verifies arrived quantities (logging any damaged or short units). Full receipt closes the transfer; variances can be resolved via Accept Short, Restock Source, Write Off, or Close.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Transfer List Controls & Live Updates",
        iconKey: "controls",
        items: [
          {
            name: "New Transfer",
            kind: "Button",
            description: "Opens the guided Transfer Creation Studio (/inventory/transfers/new).",
          },
          {
            name: "Refresh & Real-Time SSE Sync",
            kind: "Button",
            description: "Live Server-Sent Events automatically refresh transfer statuses as approvals, dispatches, driver check-ins, and receipts happen.",
          },
          {
            name: "Header KPI Chips",
            kind: "Column",
            description: "Shows Total Transfers, Awaiting Approval, In Transit, and Received / Closed counts at a glance.",
          },
          {
            name: "Status Filter Tabs (All / Draft / Requested / Approved / In Transit / Partially Received / Discrepancy / Received / Cancelled)",
            kind: "Tab",
            description: "Filters the transfer queue by exact operational stage with badge counters highlighting open discrepancies.",
          },
          {
            name: "Card vs Table View Toggle & Search",
            kind: "Filter",
            description: "Switch between visual cards and compact table rows; search by transfer number, source/destination name, driver, or vehicle.",
          },
          {
            name: "Central Supply Card (Org Multi-Entity)",
            kind: "Banner",
            description: "Displays organization-level central supply replenishment requests when operating multi-store networks.",
          },
        ],
      },
      {
        groupTitle: "Transfer Detail Page & Compliance Actions",
        iconKey: "compliance",
        items: [
          {
            name: "6-Stage Progress Tracker",
            kind: "Banner",
            description: "Visual timeline across Request → Approve → Pick → Dispatch → Receive → Close with completion dates and discrepancy alerts.",
          },
          {
            name: "Live Tracked Fleet Trip Banner ('Track Vehicle on Live Map')",
            kind: "Banner",
            description: "Appears when linked to Fleet Dispatch; displays Vehicle, Driver, Route, Trip #, and links straight to /fleet for live GPS tracking and driver_app multi-stop progress.",
          },
          {
            name: "E-Way Bill Compliance Banner (Auto ≥ ₹50,000)",
            kind: "Banner",
            description: "Automatically warns when consignment value reaches ₹50,000+, offering 1-click 'Download NIC E-Way Bill JSON' and 'Enter / Edit 12-Digit EWB No.'.",
          },
          {
            name: "Download Challan PDF & Print Slip",
            kind: "Button",
            description: "Generates an official Stock Transfer Challan & Cross-Check Slip PDF listing source/destination addresses, bin locations, batches, and unit values.",
          },
          {
            name: "Approve / Dispatch / Receive (Partial & Full) Modals",
            kind: "Modal",
            description: "Guides staff step-by-step through line-level approval qty, fleet/carrier dispatch assignment, and partial or complete receiving with damaged qty logging.",
            permission: "Warehouse / Store Manager",
          },
          {
            name: "Discrepancy Resolution Actions",
            kind: "Action",
            description: "Resolves short/damaged deliveries cleanly via Accept Short, Restock Source, Write Off, or Close so in-transit balances never hang.",
            permission: "Owner / Inventory Manager",
          },
          {
            name: "Cancel Transfer",
            kind: "Button",
            description: "Safely voids an unclosed transfer and restores reserved or in-transit stock back to the source location.",
            permission: "Owner / Warehouse Manager",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Create New Stock Transfer",
        href: "/inventory/transfers/new",
        description: "Build a new transfer with auto-fill low-stock items, FEFO batch pick, and Fleet Trip creation.",
      },
      {
        direction: "parallel",
        title: "Fleet Dispatch & Live GPS Map",
        href: "/fleet",
        description: "Track in-house delivery vehicles and multi-stop driver_app runs linked to this transfer.",
      },
      {
        direction: "downstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Logs paired Transfer Out (source) and Transfer In (destination) double-entry ledger records.",
      },
      {
        direction: "downstream",
        title: "Racks & Storage Bins",
        href: "/inventory/bins",
        description: "Put away newly received transfer stock into destination warehouse racks and bays.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Full control across all branches: create, approve, dispatch, receive, resolve discrepancies, E-Way bills, and cancel." },
      { role: "Warehouse Manager", access: "Approve outbound transfers, pick & dispatch with fleet vehicles, print challans, and record E-Way bills." },
      { role: "Store Manager", access: "Request replenishment transfers and confirm partial/full receipt at the receiving store." },
      { role: "Driver (driver_app)", access: "Sees assigned Tracked Fleet Trip stops, broadcasts live GPS, and marks transit/delivery milestones." },
    ],
  },

  /* =========================================================================
   * 6. NEW STOCK TRANSFER STUDIO
   * ========================================================================= */
  "transfers-new": {
    key: "transfers-new",
    category: "Guided Replenishment Builder",
    title: "Create New Stock Transfer",
    subtitle: "Build Warehouse → Store, Store → Store, or Warehouse → Warehouse transfers with 1-click low-stock auto-fill, batch/FEFO lot selection, and tracked fleet dispatch.",
    whyItExists:
      "Manually typing 30 low-stock SKUs, checking whether the source warehouse actually has enough available stock, picking the right expiry batch, and coordinating a delivery driver takes far too long on a busy morning. The New Transfer Studio puts source vs destination live stock side by side, auto-fills low-stock items at the destination in one click, and creates a live GPS-tracked Fleet Trip automatically.",
    keyDistinction: {
      heading: "In-House Fleet (Tracked GPS Trip) vs External Carrier",
      body: "Choose In-House Fleet + 'Create Tracked Fleet Trip' when using your own vans/drivers—the system creates a live Fleet Trip pushed directly to the driver_app with GPS map tracking. Choose External Carrier when handing cartons to a third-party transport/courier company and logging their carrier name and LR/vehicle details.",
    },
    whenToUse: [
      "When creating a routine daily replenishment from your Warehouse to a Retail Store",
      "When transferring urgent stock between two retail stores to prevent a weekend stockout",
      "When dispatching batch/expiry-tracked food or pharma items that must follow FEFO lot picking",
      "When combining stock dispatch with a live GPS-tracked driver run",
    ],
    realWorldExample: {
      scenarioTitle: "1-Click Low-Stock Restock for Kondapur Branch",
      contextBadge: "Dark Store → Retail Store · Auto-Fill",
      story:
        "The regional coordinator selects 'Hyderabad Central DC' as From and 'Kondapur Store' as To. Instead of manually searching products, they click 'Fill Low-Stock Items at Destination'—12 SKUs below Kondapur's reorder point appear instantly showing Central DC Available vs Kondapur On-Hand. For Amul Butter 500g, they select the earliest-expiring FEFO batch, toggle 'Urgent Priority', assign Van TS09-4412, and keep 'Create Tracked Fleet Trip' checked.",
      outcome:
        "Because Central DC has Auto-Approve ON, the transfer skips the approval bottleneck, immediately generates a live GPS trip for the driver app, and warns if total value crosses ₹50,000 for E-Way Bill compliance.",
    },
    steps: [
      {
        step: 1,
        title: "Pick Source (From) & Destination (To) Locations",
        summary: "Use the Grouped Location Selectors (Retail Stores, Dark Stores & Warehouses, In-Store Backrooms). The system automatically classifies the route (Replenishment, Inter-Store Rebalance, or Reverse Return) and shows whether Auto-Approve applies.",
      },
      {
        step: 2,
        title: "Add Items Manually or Click 'Fill Low-Stock Items at Destination'",
        summary: "Auto-populate every SKU running low at the destination in 1 click, or search/scan SKUs manually while viewing live Source Available vs Destination On-Hand side by side.",
      },
      {
        step: 3,
        title: "Select Quantities & FEFO Batch Lots",
        summary: "Enter requested quantities (clamped cleanly against Source Available) and pick the specific Batch # / Expiry lot for batch-tracked products.",
      },
      {
        step: 4,
        title: "Assign Logistics (In-House Fleet Trip or External Carrier)",
        summary: "Pick an In-House Fleet Vehicle & Driver (and enable 'Create Tracked Fleet Trip' for live GPS + driver_app runner) OR enter External Carrier / route details.",
      },
      {
        step: 5,
        title: "Save as Draft or Submit Transfer",
        summary: "Check the summary rail (total units, estimated ₹ value, E-Way Bill ≥ ₹50,000 notice), toggle Urgent Priority if needed, and click 'Save as Draft' or 'Submit Transfer'.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Route, Priority & Approval Controls",
        iconKey: "controls",
        items: [
          {
            name: "Grouped Location Selector (From / To)",
            kind: "Field",
            description: "Cleanly separates Retail Stores, Dark Stores & Warehouses, and In-Store Backrooms, preventing selecting the same location for both ends.",
          },
          {
            name: "Auto-Derived Direction Badge",
            kind: "Banner",
            description: "Automatically detects Warehouse → Store (Replenishment), Store → Store (Rebalance), Warehouse → Warehouse, or Store → Warehouse (Reverse Return).",
          },
          {
            name: "Auto-Approve vs Approval Queue Indicator",
            kind: "Banner",
            description: "Shows live whether this transfer will auto-approve immediately based on location settings or route to the Manager Approval Queue.",
          },
          {
            name: "Urgent Priority Toggle",
            kind: "Toggle",
            description: "Flags the transfer as high-priority across warehouse pick queues and transfer lists.",
          },
        ],
      },
      {
        groupTitle: "Item Picker, Live Stock & Batch / FEFO",
        iconKey: "table",
        items: [
          {
            name: "Fill Low-Stock Items at Destination",
            kind: "Button",
            description: "Scans the destination branch's live inventory and auto-populates all SKUs currently at or below reorder point that are available in the source location.",
          },
          {
            name: "Source vs Destination Live Stock Columns",
            kind: "Column",
            description: "Displays exact Source Available (excluding reserved stock) right next to Destination current On-Hand and Reorder Point so you never over-allocate.",
          },
          {
            name: "Batch / FEFO Lot Picker",
            kind: "Field",
            description: "For batch-tracked SKUs, lists active source batches sorted earliest-expiry-first (FEFO) with remaining lot qty so expiry dates travel accurately to the receiving store.",
          },
          {
            name: "Live Value & E-Way Bill ≥ ₹50,000 Indicator",
            kind: "Banner",
            description: "Calculates total consignment value at unit cost in real time and alerts you immediately if an NIC GST E-Way Bill will be required.",
          },
        ],
      },
      {
        groupTitle: "Logistics, Fleet Trip & Submission",
        iconKey: "actions",
        items: [
          {
            name: "In-House Fleet Mode (Vehicle + Driver)",
            kind: "Tab",
            description: "Pick from registered fleet vehicles (auto-filling its assigned driver and phone) or pick any active driver.",
          },
          {
            name: "Create Tracked Fleet Trip Toggle",
            kind: "Toggle",
            description: "Automatically creates a linked Fleet Trip so the driver sees the stop inside driver_app and dispatchers track live GPS coordinates on /fleet.",
          },
          {
            name: "External Carrier Mode",
            kind: "Tab",
            description: "Logs third-party transporter/courier name, vehicle registration, driver contact, and route notes when not using in-house fleet.",
          },
          {
            name: "Save as Draft vs Submit Transfer",
            kind: "Button",
            description: "Save Draft keeps the transfer editable without locking stock; Submit Transfer initiates the official approval/pick lifecycle.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Stock Transfers Console",
        href: "/inventory/transfers",
        description: "View, approve, dispatch, receive, and print challans for all created transfers.",
      },
      {
        direction: "parallel",
        title: "Fleet Dispatch & Live GPS Map",
        href: "/fleet",
        description: "Monitor Tracked Fleet Trips and multi-stop driver deliveries in real time.",
      },
      {
        direction: "upstream",
        title: "Batch & Expiry Control",
        href: "/inventory/expiry",
        description: "Active batches maintained here populate the FEFO lot dropdown during transfer creation.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Can initiate transfers between any locations and create tracked fleet trips." },
      { role: "Warehouse / Store Manager", access: "Can create replenishment or rebalance requests for assigned locations." },
      { role: "Inventory Clerk", access: "Can prepare Draft transfers for manager review and submission." },
    ],
  },

  /* =========================================================================
   * 7. STOCK MOVEMENTS (IMMUTABLE LEDGER)
   * ========================================================================= */
  movements: {
    key: "movements",
    category: "Immutable Double-Entry Audit Trail",
    title: "Stock Movements Ledger",
    subtitle: "Complete, tamper-proof ledger of every stock addition and deduction across all stores and warehouses with before/after balances and full voucher drill-downs.",
    whyItExists:
      "When a store owner asks 'Why did we have 50 bags of rice on Monday and only 34 today?', guesswork destroys trust. Stock Movements is an append-only accounting ledger—just like a bank passbook for inventory. Nobody can silently edit or delete a historical entry; every sale, GRN, transfer, cycle count, opening import, return, or write-off leaves a timestamped, user-attributed movement voucher.",
    keyDistinction: {
      heading: "Immutable Passbook Design",
      body: "Entries in Stock Movements are NEVER edited or deleted after posting. If an error occurred (like uploading the wrong opening stock sheet or typing the wrong count), the system posts a compensating reversal or adjustment entry so auditors and chartered accountants can verify 100% of history.",
    },
    whenToUse: [
      "When investigating why an SKU's on-hand stock dropped unexpectedly or went negative",
      "During monthly/quarterly CA stock audits to reconcile Opening + Purchases − Sales − Waste = Closing",
      "When verifying whether a POS sale, GRN receipt, or Stock Transfer properly posted to the ledger",
      "When exporting filtered movement history to Excel/CSV for accounting or loss-prevention review",
    ],
    realWorldExample: {
      scenarioTitle: "Tracing a Missing 12-Pack Case of Cooking Oil in 15 Seconds",
      contextBadge: "Loss Prevention · Audit Investigation",
      story:
        "During a shelf check, the manager sees 12 fewer bottles of 'Fortune Sunlite Oil 1L' than expected. They click 'History' from the Stock page—landing on Stock Movements pre-filtered to that SKU. Scanning the Before/After Balance column, they immediately see: +24 (GRN #PO-1042), -10 (POS Sales), and -12 (Transfer Out #TRF-088 to Jubilee Hills Store by Ravi).",
      outcome:
        "Clicking the Eye icon opens Movement Voucher Detail showing the exact linked Transfer link and actor timestamp—confirming zero theft and resolving the discrepancy in seconds.",
    },
    steps: [
      {
        step: 1,
        title: "Filter by Location, Movement Type, or Date Range",
        summary: "Select All Locations or a specific Warehouse/Store, pick a Movement Type tab (Opening, Purchase, Sale, Transfer, Waste, Count, Adjustment), and optionally set From/To dates.",
      },
      {
        step: 2,
        title: "Search by Product Name, SKU, or Audit Note",
        summary: "Type any keyword (e.g. 'Amul', 'SKU-104', or 'broken') to instantly narrow thousands of entries.",
      },
      {
        step: 3,
        title: "Read Quantity Delta, Before/After Balance & Source Reference",
        summary: "Green '+' deltas indicate stock coming in; red '-' deltas indicate stock going out. Click any Source Reference pill to jump directly to the originating PO, Transfer, or Order.",
      },
      {
        step: 4,
        title: "Inspect Full Movement Voucher Detail (Eye Icon)",
        summary: "Click the Eye icon on any row to open /inventory/movements/[id] for full voucher metadata, unit cost snapshot, batch info, actor attribution, and linked source document.",
      },
      {
        step: 5,
        title: "Export Filtered Ledger to CSV",
        summary: "Click 'Export CSV' to share clean audit records with your finance or accounting team.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header & Filter Toolbar",
        iconKey: "filters",
        items: [
          {
            name: "Movement Type Tabs (All / Opening / Purchase / Sale / Transfer / Waste / Count / Adjustment)",
            kind: "Tab",
            description: "Filters the ledger by exact business event type with live counts for each category.",
          },
          {
            name: "Location Filter Dropdown",
            kind: "Filter",
            description: "View consolidated ledger across All Locations or isolate a single Retail Store or Warehouse.",
          },
          {
            name: "From Date & To Date Pickers",
            kind: "Filter",
            description: "Restricts the ledger to a specific audit period, shift, or financial month.",
          },
          {
            name: "Search Input (Item, SKU, or Note)",
            kind: "Filter",
            description: "Matches product name, SKU code, or custom reason/audit notes written by staff.",
          },
          {
            name: "Export CSV & Refresh",
            kind: "Button",
            description: "Exports the active filtered rows to CSV or refreshes the ledger with the newest POS/GRN events.",
          },
        ],
      },
      {
        groupTitle: "Ledger Table Columns & Voucher Drill-Down",
        iconKey: "table",
        items: [
          {
            name: "Movement Type Badge",
            kind: "Column",
            description: "Color-coded event tag: Sale, GRN / Purchase, Transfer Out/In, Adjustment, Cycle Count, Opening, Return, or Batch Write-Off.",
          },
          {
            name: "Qty Delta & Before / After Balance",
            kind: "Column",
            description: "Shows the signed quantity change (+ / -) alongside exact running stock balance before and after the transaction.",
          },
          {
            name: "Source Reference Link",
            kind: "Action",
            description: "Deep-links straight to the originating Purchase Order (/purchases/[id]), Stock Transfer (/warehouse/transfers/[id]), or Order (/orders/[id]).",
          },
          {
            name: "Actor & Timestamp",
            kind: "Column",
            description: "Displays the exact staff member (or System/POS) and IST timestamp when the ledger entry was written.",
          },
          {
            name: "Eye Icon — Full Movement Voucher Detail",
            kind: "Action",
            description: "Opens /inventory/movements/[id] showing the complete tamper-proof movement voucher, unit cost, reason note, and printable audit summary.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Live Stock & Adjustments",
        href: "/stock",
        description: "Click 'History' on any SKU there to jump here pre-filtered to that product.",
      },
      {
        direction: "upstream",
        title: "Purchase Orders & GRN",
        href: "/inventory/purchase-orders",
        description: "Receiving goods via GRN writes 'purchase' entries here automatically.",
      },
      {
        direction: "upstream",
        title: "Cycle Counts & Stock Audit",
        href: "/inventory/counts",
        description: "Approving a cycle count posts audited 'count' variance entries here.",
      },
      {
        direction: "downstream",
        title: "Inventory Analytics Reports",
        href: "/inventory/reports",
        description: "Usage, COGS, Turnover, and Waste reports aggregate directly from this ledger.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin / Auditor", access: "Full read-only audit access across all locations and CSV export." },
      { role: "Store / Warehouse Manager", access: "Full read-only ledger visibility for assigned locations." },
      { role: "All Roles", access: "Ledger entries are strictly immutable—no role can modify or delete historical movement records." },
    ],
  },

  /* =========================================================================
   * 8. CYCLE COUNTS & STOCK AUDIT STUDIO
   * ========================================================================= */
  counts: {
    key: "counts",
    category: "Stock Audit & Shrinkage Control",
    title: "Cycle Counts & Stock Audit Studio",
    subtitle: "Run blind or guided physical shelf audits by category, low stock, or rapid barcode scan with live financial variance tracking and atomic approval.",
    whyItExists:
      "Even well-run supermarkets develop silent stock drift—unrecorded breakage, mis-scanned variants at POS, supplier short-packs, or pilferage. Instead of shutting down the whole store once a year for a painful wall-to-wall count, Cycle Counts let your team audit one aisle, one category, or high-risk items every week with Blind Count integrity and exact Rupee (₹) shrinkage reporting.",
    keyDistinction: {
      heading: "Why Cycle Counts Exist vs Single-Item 'Update Stock'",
      body: "'Update Stock' on /stock is for a quick 1-item incident (e.g. 1 broken jar). Cycle Counts is an enterprise multi-SKU audit session: it supports Blind Counting (hiding expected qty so staff actually count shelves instead of rubber-stamping system numbers), rapid barcode '+1' scanning, draft save/restore across shifts, live Shortage (-₹) / Excess (+₹) / Net Variance ₹ totals, Reserved Qty lock protection, and a single atomic Posted Count History audit record.",
    },
    whenToUse: [
      "Weekly rotating category audits (e.g., Dairy & Chilled on Mondays, Personal Care on Wednesdays, Beverages on Fridays)",
      "Reconciling Low & Negative Stock SKUs before placing major purchase orders",
      "Blind surprise audits when shrinkage or pilferage is suspected in high-value aisles",
      "Month-end physical stock verification for finance and management sign-off",
    ],
    realWorldExample: {
      scenarioTitle: "Friday Night Blind Audit of Personal Care Aisle",
      contextBadge: "Supermarket Audit · Blind Count + Barcode Scan",
      story:
        "The store manager selects 'Banjara Hills Store', picks Scope = 'By Category → Personal Care' (45 SKUs), and toggles 'Blind Count: ON'. The expected quantities vanish so the floor clerk cannot cheat. The clerk scans items with a handheld scanner in the Rapid Barcode bar (each scan increments Counted Qty +1), clicks 'Save Draft' during a customer rush, and resumes 20 minutes later via 'Restore Draft'. Before posting, the manager toggles 'Reveal Variance & Review'—spotting 3 missing shampoo bottles (-₹1,140 Shortage) and 1 extra soap pack (+₹65 Excess), Net Variance -₹1,075.",
      outcome:
        "One click on 'Approve & Post 45 Adjustments' updates all variances atomically, writes audited ledger entries, and archives the session permanently under 'Posted Count History'.",
    },
    steps: [
      {
        step: 1,
        title: "Choose Location, Audit Scope & Blind Count Mode",
        summary: "Pick your Store, Dark Store, or Backroom; choose a Scope Preset (All Catalog, By Category, Low & Negative Stock Only, or Rapid Barcode Scan); toggle Blind Count ON to hide expected stock during counting.",
      },
      {
        step: 2,
        title: "Count Shelves via Typing or Rapid Barcode +1 Scan",
        summary: "Scan item barcodes in the Rapid Barcode bar (pressing Enter increments Counted Qty by +1 automatically) or enter physical quantities directly in the sheet.",
        tip: "If an SKU has active Reserved stock for pending orders, the input warns you ('Below Reserved') and blocks unsafe under-counting.",
      },
      {
        step: 3,
        title: "Save Draft Mid-Shift & Export CSV If Needed",
        summary: "Pause any long audit safely with 'Save Draft' (persisted per location and restorable with one click) or export the active count sheet via 'Export CSV'.",
      },
      {
        step: 4,
        title: "Reveal Variance & Audit Financial Impact (₹)",
        summary: "Toggle Blind Mode OFF (or click 'Reveal Variance & Review') to inspect Items Counted, Exact Matches, Shortage Units (-₹), Excess Units (+₹), and Net Variance ₹.",
      },
      {
        step: 5,
        title: "Approve & Post Adjustments Atomically",
        summary: "Add an audit note (e.g. 'Monthly Aisle 1–4 blind count') and click 'Approve & Post Adjustments'. Every variance posts atomically to the stock ledger and appears in 'Posted Count History'.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header Actions & Audit Setup Bar",
        iconKey: "controls",
        items: [
          {
            name: "Grouped Location Selector",
            kind: "Filter",
            description: "Selects the Retail Store, Dark Store/Warehouse, or In-Store Backroom being audited.",
          },
          {
            name: "Audit Scope Presets (All Catalog / By Category / Low & Negative Stock / Rapid Barcode Scan)",
            kind: "Button",
            description: "Instantly populates your audit sheet with up to 200 catalog SKUs, one chosen category, only low/negative SKUs, or a blank sheet focused on the rapid barcode scanner.",
          },
          {
            name: "Blind Count Mode Switch (ON / OFF)",
            kind: "Toggle",
            description: "Hides Expected On-Hand, Variance, Value Impact, and KPI figures while counting so staff count honestly without bias. Reveal before approval.",
          },
          {
            name: "Save Draft & Restore Draft Banner",
            kind: "Button",
            description: "Saves an in-progress audit locally per location (preserving blind mode, notes, and counted lines) and offers 1-click Restore or Discard when you return.",
          },
          {
            name: "Export CSV & Refresh",
            kind: "Button",
            description: "Exports the active count sheet (expected, counted, variance, ₹ impact) to CSV or refreshes catalog/history from the server.",
          },
        ],
      },
      {
        groupTitle: "Live Financial Variance KPIs & Barcode Assist",
        iconKey: "analytics",
        items: [
          {
            name: "5 Live KPI Cards (Items Counted / Exact Matches / Shortage -₹ / Excess +₹ / Net Variance ₹)",
            kind: "Column",
            description: "Updates on every keystroke or barcode scan to quantify real Rupee shrinkage and overage before posting (masked cleanly while Blind Mode is ON).",
          },
          {
            name: "Rapid Barcode +1 Scan Input",
            kind: "Field",
            description: "Works with USB/Bluetooth barcode scanners or typing SKU/name. Exact barcode/SKU match + Enter adds the item (if absent) and increments its Counted Qty by +1 with a green 'Last scanned' confirmation pill.",
          },
          {
            name: "Clear Sheet Button",
            kind: "Button",
            description: "Empties the current unposted draft sheet so you can start a fresh audit scope.",
          },
        ],
      },
      {
        groupTitle: "Variance Table Guards, Approval & History",
        iconKey: "table",
        items: [
          {
            name: "Reserved Qty Lock Guard ('Below Reserved')",
            kind: "Banner",
            description: "Highlights any row in rose red and prevents posting if the counted physical qty is lower than units currently Reserved for active online orders or pending transfers.",
          },
          {
            name: "Reveal Variance & Review Button",
            kind: "Button",
            description: "Shown in the approval footer during Blind Count so managers can unmask variances right before final sign-off.",
          },
          {
            name: "Approve & Post Adjustments",
            kind: "Button",
            description: "Atomically posts all counted lines (enabled only once every line has a valid count and zero Reserved Qty violations) and updates stock balances + ledger.",
            permission: "Owner / Store or Warehouse Manager",
          },
          {
            name: "Posted Count History Tab",
            kind: "Tab",
            description: "Permanent archive of every completed cycle count showing audit note, timestamp, matched/shortage/excess badges, and per-SKU expected (on_hand_qty), counted, and variance (delta_qty) breakdown.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Live Stock & Balances",
        href: "/stock",
        description: "Identify negative or suspicious SKU balances before launching a targeted count.",
      },
      {
        direction: "downstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Every non-zero variance approved here creates a 'count' ledger entry with full audit trace.",
      },
      {
        direction: "downstream",
        title: "Inventory Analytics (Waste & Shrinkage)",
        href: "/inventory/reports",
        description: "Shortage patterns discovered during cycle counts feed shrinkage analysis.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Run blind/guided audits, reveal variances, and approve & post adjustments across all locations." },
      { role: "Store / Warehouse Manager", access: "Run audits, review financial variance ₹ impact, and approve adjustments for assigned locations." },
      { role: "Inventory Clerk", access: "Conduct physical blind counts, scan barcodes, and Save Draft for manager review & approval." },
    ],
  },

  /* =========================================================================
   * 9. RACKS & STORAGE BINS (PUT-AWAY & PICK-PATH)
   * ========================================================================= */
  bins: {
    key: "bins",
    category: "Warehouse Slotting & Floor Canvas",
    title: "Racks & Bins",
    subtitle: "Map storage zones and rack tiles on a clean Floor-Live canvas, drag to arrange your room layout, assign unbinned stock, print rack barcode labels, and track putaway history.",
    whyItExists:
      "Knowing you have 50 cartons of noodles 'somewhere in the warehouse' wastes 15 minutes per order when pickers hunt across aisles. Racks & Bins gives every physical rack or shelf slot a unique barcode address (like A1, R1-S2) and pick-path sequence (#1, #2, #3) so newly received GRN stock gets slotted cleanly and order pickers walk straight to the exact rack.",
    keyDistinction: {
      heading: "Important: 'Bin' Means a Warehouse Shelf / Rack Storage Slot — NOT a Trash Bin!",
      body: "In global warehouse management (WMS), a 'Bin' (or Rack/Slot) is a clean, labeled physical storage spot on a shelf or floor zone (for example: Cold Zone → Rack A1). Storing goods into a bin means placing sellable inventory in its proper address—it has nothing to do with waste or trash disposal!",
    },
    whenToUse: [
      "Right after receiving a Purchase Order GRN or Stock Transfer when goods appear in the Unbinned Stock drawer",
      "When mapping out physical Zones (Dry Grocery, Cold Room, Main Godown) and arranging racks to mirror your room",
      "When printing scannable Rack Barcode Labels to stick onto physical shelves",
      "When moving/re-slotting cartons from overflow racks down to fast-picking racks",
    ],
    realWorldExample: {
      scenarioTitle: "Mapping & Slotting Hyderabad Dark Store Racks",
      contextBadge: "Dark Store WMS · Interactive Floor Canvas",
      story:
        "After opening a new Dark Store, the manager clicks '+ Add Rack', picks 'Multiple Racks' to create A1–A6 in ZONE-A (watching the live preview on the canvas and each new rack light up with a glowing border), then taps the Edit Layout pencil to drag A1–A6 to match their real room. When a morning GRN of 60 cases arrives, they open the 'Unbinned' pill, assign cases straight to A1, and print the barcode label.",
      outcome:
        "Every unit has a clear rack address, tiles change border color automatically from Empty (green) → Stocked (brand) → Near Full (amber) → Full (red), and pickers locate items in seconds.",
    },
    steps: [
      {
        step: 1,
        title: "Select Location & Add Racks (Single or Batch)",
        summary: "Choose your warehouse, backroom, or store at top left, then click '+ Add Rack'. Add a single rack or switch to 'Multiple Racks' (e.g. A1–A6). Watch the live preview tile on the canvas and the glowing highlight when created.",
      },
      {
        step: 2,
        title: "Optional: Arrange Your Room Layout (Pencil Icon)",
        summary: "Click the Pencil icon in the top-right toolbar to enter Edit Layout mode. Drag any rack tile to match your physical room layout (saved automatically), or click 'Auto-Align Grid' anytime.",
      },
      {
        step: 3,
        title: "Assign Unbinned Stock (Put-Away)",
        summary: "Click the 'Unbinned' pill to view on-hand items not yet placed on a rack, or click any green Empty rack tile and choose 'Assign Stock (Putaway)' to place units inside it.",
      },
      {
        step: 4,
        title: "Inspect, Move / Re-Slot & Print Barcode Labels",
        summary: "Click any rack tile on the canvas to open its slide-over Inspector drawer—view stored SKUs, Move stock to another rack, Edit capacity/coordinates, Print a thermal barcode label, or Delete an empty rack.",
      },
      {
        step: 5,
        title: "Review Storage Activity Ledger",
        summary: "Click the History icon in the toolbar to audit every put-away movement with IST timestamps, rack codes, quantities, and notes.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Floor Canvas, Zones & Status Pills",
        iconKey: "controls",
        items: [
          {
            name: "Zone Filter Pills (Row 1)",
            kind: "Filter",
            description: "Switch between All Zones or a specific room/section (e.g. ZONE-A, COLD-ROOM) with live rack counts, plus a quick '+ Zone' shortcut.",
          },
          {
            name: "Status Filter Pills (Row 2)",
            kind: "Filter",
            description: "Filter the canvas instantly by Empty (green), Stocked (brand), Near Full ≥75% (amber), Full ≥95% (rose), or Inactive racks.",
          },
          {
            name: "Edit Layout (Pencil Icon) & Auto-Align",
            kind: "Action",
            description: "Enables drag-to-arrange floor positioning on the dotted canvas (snaps to a clean 16px grid and saves per location), with 1-click Auto-Align Grid reset.",
          },
          {
            name: "Canvas / Table Toggle, Zoom & Fullscreen",
            kind: "Action",
            description: "Switch between the Floor Canvas and Table view, zoom smoothly (70%–140%) using the floating bottom-right pill, or expand Fullscreen.",
          },
        ],
      },
      {
        groupTitle: "Adding Racks, Unbinned Queue & Slide-Over Inspector",
        iconKey: "modal",
        items: [
          {
            name: "+ Add Rack (Single & Multiple Batch Mode)",
            kind: "Modal",
            description: "Opens a non-blocking side panel so you see a live pulsing Ghost Preview tile on the canvas while typing, followed by a glowing border highlight when created.",
          },
          {
            name: "Unbinned Stock Drawer",
            kind: "Tab",
            description: "Calculates On-Hand minus Binned Qty for every SKU so receiving teams see which newly arrived stock still needs to be assigned to a rack.",
          },
          {
            name: "Rack Inspector Slide-Over Drawer",
            kind: "Modal",
            description: "Opens when you click any rack tile—displays status, Pick-Path #1/#2/#3, stored SKUs, recent rack activity, and quick action buttons.",
          },
          {
            name: "Max Capacity Units",
            kind: "Field",
            description: "Optional unit limit per rack that drives automatic Near Full (amber) and Full (rose) tile borders.",
          },
        ],
      },
      {
        groupTitle: "Rack Operations, Labels & Activity Log",
        iconKey: "actions",
        items: [
          {
            name: "Move / Re-Slot Stock",
            kind: "Modal",
            description: "Transfers a chosen quantity of an SKU from one rack to another (e.g. Overflow Rack → Fast-Pick Rack) with instant canvas glow confirmation.",
          },
          {
            name: "Edit / Delete Rack",
            kind: "Action",
            description: "Updates Zone, Rack Code, Aisle, Rack, Shelf, Max Capacity, or Status—or deletes an empty rack.",
            permission: "Owner / Warehouse Manager",
          },
          {
            name: "Print Bin Barcode Label",
            kind: "Button",
            description: "Generates a crisp printable barcode & location label (Zone / Aisle / Bin Code) ready for thermal label printers.",
          },
          {
            name: "Storage Activity Live Timeline",
            kind: "Tab",
            description: "Chronological log of all put-away receipts, barcode scans, and bin-to-bin re-slot transfers.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Purchase Orders & GRN",
        href: "/inventory/purchase-orders",
        description: "Goods received via GRN automatically appear in your Unbinned Queue ready for put-away.",
      },
      {
        direction: "upstream",
        title: "Warehouses & Storage Hubs",
        href: "/inventory/warehouses",
        description: "Create physical warehouses and departments before slotting bins inside them.",
      },
      {
        direction: "downstream",
        title: "Stock Transfers (Pick Slips)",
        href: "/inventory/transfers",
        description: "Transfer Challans & Pick Slips automatically display the exact Bin Codes where each SKU sits.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Warehouse Manager", access: "Create/edit/delete rack bays, set pick-path & capacities, print labels, put-away, and re-slot stock." },
      { role: "Warehouse Picker / Put-Away Staff", access: "Execute drag-and-drop put-away, scan bin barcodes, re-slot stock, and print bin labels." },
    ],
  },

  /* =========================================================================
   * 10. BATCH & EXPIRY CONTROL (FEFO)
   * ========================================================================= */
  expiry: {
    key: "expiry",
    category: "FEFO Shelf-Life & Food Safety Compliance",
    title: "Batch & Expiry Control",
    subtitle: "Enforce FEFO (First-Expired, First-Out) lot deduction, monitor 5 expiry health buckets, run 1-click clearance markdowns, quarantine safety recalls, and write off expired stock.",
    whyItExists:
      "In groceries, dairy, bakery, cosmetics, and pharmacy retail, expired goods on shelves create both massive margin loss and severe FSSAI/regulatory risk. Batch & Expiry Control tracks every lot's Manufacturing Date, Expiry Date, and unit cost—automatically prioritizing earliest-expiring stock (FEFO) at POS and online checkout while giving managers proactive clearance and instant recall quarantine tools.",
    keyDistinction: {
      heading: "How FEFO Automatic Deduction Works",
      body: "FEFO stands for First-Expired, First-Out. Whenever a cashier bills an item at POS or an online order allocates inventory, SelfX automatically deducts from the active, non-recalled batch with the earliest Expiry Date first—preventing older lots from getting buried behind fresh deliveries. Recalled (Quarantined) batches are instantly locked out from both POS billing and Online Store availability.",
    },
    whenToUse: [
      "Daily check of the '≤ 7 Days' and '≤ 30 Days' buckets to apply clearance markdowns before stock expires",
      "Immediately when a manufacturer or FSSAI issues a product safety recall—click 'Recall' to block sales across POS & Online in 1 second",
      "When logging a manual batch receipt (+ Add Batch) with Mfg Date auto-calculating Expiry Date from product shelf life",
      "When clearing expired lots via 'Mark Expired', 'Write Off', or 'Return to Supplier'",
    ],
    realWorldExample: {
      scenarioTitle: "Recovering Margin on Near-Expiry Yogurt + Instant Safety Recall",
      contextBadge: "Perishable Grocery · FEFO & Clearance Markdown",
      story:
        "On Tuesday morning, the '≤ 7 Days' bucket flags 40 tubs of 'Epigamia Greek Yogurt' (Batch #EP-902) expiring in 4 days. Instead of waiting to throw them away at 100% loss, the manager clicks 'Markdown', picks '35% Off', clicks 'Print Clearance Label' for yellow shelf stickers, and sells all 40 tubs before Thursday. Later that afternoon, a supplier sends a recall alert on Batch #CH-411 of a chocolate bar—1 click on 'Recall' quarantines the batch so POS cashiers cannot accidentally scan and sell it.",
      outcome:
        "Zero food waste on the yogurt, 65% revenue recovered, and 100% regulatory protection on the recalled lot (with audited 'Release Quarantine' available if QA later clears it).",
    },
    steps: [
      {
        step: 1,
        title: "Choose Location & Scan the 5 Health Buckets",
        summary: "Pick your Store or Warehouse and review top KPI chips & filter tabs: Expired, ≤ 7 Days (FEFO Urgent), ≤ 30 Days (Near Expiry), ≤ 90 Days, Healthy, and Quarantined / Recalled.",
      },
      {
        step: 2,
        title: "Add or Receive Batches (Auto Shelf-Life Calculation)",
        summary: "Batches are created automatically during Purchase Order GRN receiving, or manually via '+ Add Batch' (entering Mfg Date automatically computes Expiry Date using the product's shelf life and records Unit Cost for FIFO valuation).",
      },
      {
        step: 3,
        title: "Recover Value on Near-Expiry Stock via 'Markdown'",
        summary: "On batches expiring within 7–30 days, click 'Markdown' to set a 15% / 25% / 35% / 50% discount or Fixed Clearance ₹ price and jump straight to 'Print Clearance Label'.",
      },
      {
        step: 4,
        title: "Quarantine Recalls or Return to Supplier",
        summary: "Click 'Recall' with a mandatory reason to instantly block POS/Online sales (and 'Release Quarantine' with QA notes if cleared later), or click 'Return to Supplier' to jump straight into Damages & Returns pre-filled with that exact batch.",
      },
      {
        step: 5,
        title: "Mark Expired & Write Off Unsellable Lots",
        summary: "On past-expiry rows, click 'Mark Expired' to freeze sellability and 'Write Off' to deduct unsellable units cleanly as waste/expired on the stock ledger.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header Controls & 5 Health Buckets",
        iconKey: "filters",
        items: [
          {
            name: "Location Switcher Dropdown",
            kind: "Filter",
            description: "Switches batch ledger between any Warehouse or Retail Store.",
          },
          {
            name: "+ Add Batch Modal",
            kind: "Modal",
            description: "Creates a tracked batch and atomically posts its stock layer: Product, Batch #, Quantity, Mfg Date (auto-computes Expiry Date from configured shelf life), Expiry Date, and Unit Cost (₹) powering FIFO valuation.",
            permission: "Owner / Warehouse or Store Manager",
          },
          {
            name: "Health Bucket Filter Tabs (All / Expired / ≤7d / ≤30d / ≤90d / Healthy / Quarantined)",
            kind: "Tab",
            description: "Segments every lot by days remaining to expiry plus a dedicated red tab for Quarantined / Recalled lots.",
          },
          {
            name: "FEFO Rank Column (#1, #2, #3...)",
            kind: "Column",
            description: "Displays exact First-Expired, First-Out priority order used by POS billing and online order allocation.",
          },
          {
            name: "Export CSV & Search",
            kind: "Button",
            description: "Searches by product name, SKU, or Batch # and exports the active expiry bucket to CSV.",
          },
        ],
      },
      {
        groupTitle: "Every Post-Creation Batch Action Explained",
        iconKey: "actions",
        items: [
          {
            name: "Markdown Modal (% Off Presets 15/25/35/50% or Fixed Clearance ₹)",
            kind: "Modal",
            description: "Applies an immediate clearance discount to recover cash before expiry, supports 'Clear Markdown' to restore regular price, and links to 'Print Clearance Label →' (/products/labels).",
            permission: "Owner / Store Manager",
          },
          {
            name: "Recall (Quarantine)",
            kind: "Modal",
            description: "Immediately moves the batch into the Quarantined/Recalled tab with audit reason & timestamp, blocking it from POS checkout, Online Store stock, and FEFO picking.",
            permission: "Owner / QA / Store or Warehouse Manager",
          },
          {
            name: "Release Quarantine (Un-Recall)",
            kind: "Modal",
            description: "Available inside the Quarantined/Recalled tab to restore a lot back to active sellable inventory after QA lab/supplier clearance (requires mandatory release audit note).",
            permission: "Owner / QA Manager",
          },
          {
            name: "Write Off (waste/expired)",
            kind: "Modal",
            description: "Deducts expired or spoiled batch quantity from both the batch balance and warehouse stock ledger under waste/expired.",
            permission: "Owner / Store or Warehouse Manager",
          },
          {
            name: "Mark Expired",
            kind: "Button",
            description: "Appears automatically on lots whose expiry date has passed (days ≤ 0) to flag status as expired and stop accidental picking.",
          },
          {
            name: "Edit Batch",
            kind: "Modal",
            description: "Corrects typographical mistakes in Batch #, Mfg Date, Expiry Date, or Unit Cost (₹) without altering physical quantity.",
            permission: "Owner / Warehouse Manager",
          },
          {
            name: "Return to Supplier",
            kind: "Action",
            description: "Opens Damages & Returns (/inventory/damages) pre-filled with the exact Location, Item, and Batch # so you can issue a supplier return debit note.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Purchase Orders & GRN",
        href: "/inventory/purchase-orders",
        description: "Entering Batch #, Mfg Date, and Expiry during GRN automatically creates tracked batches here.",
      },
      {
        direction: "downstream",
        title: "Damages & Supplier Returns",
        href: "/inventory/damages",
        description: "Return near-expiry or recalled batches to vendors via the 'Return to Supplier' shortcut.",
      },
      {
        direction: "downstream",
        title: "Print Clearance Labels",
        href: "/products/labels",
        description: "Print discounted clearance shelf/barcode stickers immediately after applying a Markdown.",
      },
      {
        direction: "downstream",
        title: "Stock Transfers (FEFO Lot Pick)",
        href: "/inventory/transfers/new",
        description: "Active batches appear in earliest-expiry order when transferring stock to retail branches.",
      },
    ],
    rbacSummary: [
      { role: "Owner / QA / Manager", access: "Add/Edit batches, apply clearance Markdowns, trigger Recall/Release Quarantine, Mark Expired, and Write Off." },
      { role: "Inventory Staff", access: "View FEFO ranks, inspect upcoming expiry buckets, and trigger supplier return drafts." },
    ],
  },

  /* =========================================================================
   * 11. INVENTORY ANALYTICS & REPORTS (7 TABS)
   * ========================================================================= */
  reports: {
    key: "reports",
    category: "Financial Valuation & BI Analytics",
    title: "Inventory Reports & Analytics",
    subtitle: "7 specialized analytical views—Stock Value (WAC vs FIFO), Usage, Turnover & Dead Stock, Reorder Forecast, COGS & Margin, Waste & Shrinkage, and Supplier Purchasing Spend.",
    whyItExists:
      "Growing a retail chain profitably requires answering seven tough financial questions every month: How much cash is sitting on our shelves (WAC vs true FIFO)? Which SKUs are flying vs dead stock? When will top sellers stock out? What is our true COGS and gross margin? How much money are we losing to waste? And where is our purchasing budget going? All seven live right here with instant CSV export.",
    keyDistinction: {
      heading: "Weighted Average Cost (WAC) vs True FIFO Batch Valuation",
      body: "Weighted Average Cost (WAC) averages the cost of all units on hand—simple and standard for steady-price packaged goods. True FIFO (First-In, First-Out) values inventory using exact remaining Batch Cost Layers so price inflation or seasonal commodity shifts reflect accurately on your P&L. You can see both figures side by side and switch your organization's Valuation Basis anytime via '/reports/settings'.",
    },
    whenToUse: [
      "Monthly financial closing & CA inventory valuation reports (WAC vs FIFO)",
      "Weekly dead-stock review to identify non-moving SKUs tying up shelf space and capital",
      "Before quarterly vendor negotiations to inspect Supplier Purchasing Spend & unit cost trends",
      "Monthly loss-prevention review of Waste, Spoilage & Shrinkage by cause and store",
    ],
    realWorldExample: {
      scenarioTitle: "Spotting ₹1.8 Lakh of Dead Stock & Cutting Dairy Waste by 40%",
      contextBadge: "Multi-Store Finance Review · 7-Tab Analytics",
      story:
        "During the monthly review, the owner opens Inventory Reports filtered to 'Perishable (Class 1)' over the Last 30 Days. The Waste tab reveals 68% of spoilage comes from one branch over-ordering artisan bread, while switching to the Turnover tab flags 22 slow/dead specialty sauces holding ₹1.8L of idle cash. Switching to Stock Value compares True FIFO valuation vs Weighted Average right before filing monthly GST/accounting books.",
      outcome:
        "The chain bundles slow sauces into weekend promotions, tightens bread reorder caps via the Forecast tab, and exports clean COGS + Stock Value CSVs for their accountant.",
    },
    steps: [
      {
        step: 1,
        title: "Pick One of the 7 Analytics Tabs",
        summary: "Switch seamlessly across Stock Value, Usage, Turnover, Forecast, COGS, Waste, and Purchasing.",
      },
      {
        step: 2,
        title: "Filter by Inventory Class, Location & Date Window",
        summary: "Slice analytics by All Classes / Perishable (Class 1) / Non-Food (Class 2), isolate All Locations or 1 Store/Warehouse, and choose a preset (7d, 30d, 90d, This Month) or custom From/To dates.",
      },
      {
        step: 3,
        title: "Verify Valuation Basis (WAC vs True FIFO)",
        summary: "Check the Valuation badge in the header (and click 'Valuation Basis' to open /reports/settings if you want to switch between Weighted Average and True FIFO Batch Layers).",
      },
      {
        step: 4,
        title: "Drill into Charts & Line-Item Tables",
        summary: "Inspect interactive ECharts visualizations (Category Donut, Top 10 Value SKUs, Daily Consumption Trend, Velocity Pie, Margin/Waste trends) and sort/review SKU-level breakdown tables.",
      },
      {
        step: 5,
        title: "Export CSV for Accounting & Leadership",
        summary: "Click 'Export CSV' on any tab to download that exact filtered analytical dataset.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header & Global Slicing Controls",
        iconKey: "filters",
        items: [
          {
            name: "Valuation Basis Button",
            kind: "Button",
            description: "Opens /reports/settings to toggle organization accounting valuation between Weighted Average Cost (WAC) and True FIFO (Batch Layers).",
            permission: "Owner / Finance Admin",
          },
          {
            name: "Inventory Classification Toggle (All / Perishable Class 1 / Non-Food Class 2)",
            kind: "Filter",
            description: "Isolates perishable food/dairy metrics from dry/non-food retail goods across all 7 report tabs.",
          },
          {
            name: "Location Selector & Date Presets (7d / 30d / 90d / This Month / Custom)",
            kind: "Filter",
            description: "Applies branch scope and time window across Usage, Turnover, Forecast, COGS, Waste, and Purchasing (Stock Value is always a live snapshot).",
          },
          {
            name: "Export CSV & Refresh",
            kind: "Button",
            description: "Downloads the currently open report tab's table as CSV or recalculates live metrics.",
          },
        ],
      },
      {
        groupTitle: "All 7 Inventory Analytics Tabs Explained",
        iconKey: "analytics",
        items: [
          {
            name: "1. Stock Value Tab",
            kind: "Tab",
            description: "Live inventory capital valuation comparing WAC vs True FIFO side-by-side, Valuation by Category donut, Top 10 Highest-Value SKUs chart, and SKU-level Share % table.",
          },
          {
            name: "2. Usage Tab",
            kind: "Tab",
            description: "Tracks daily stock outflow (Sold + Transfer Out + Waste), Avg Daily Usage velocity, and daily In vs Out consumption trend chart.",
          },
          {
            name: "3. Turnover Tab",
            kind: "Tab",
            description: "Classifies every SKU as Fast, Normal, Slow, or Dead Stock with Turnover Ratio, Days of Cover, Velocity Pie chart, and Dead Stock Capital (₹) tied up.",
          },
          {
            name: "4. Forecast Tab",
            kind: "Tab",
            description: "Predicts Days Until Stockout per SKU based on real usage velocity, flagging critical stockout risks, Suggested Reorder Qty, and Estimated Restock Budget (₹).",
          },
          {
            name: "5. COGS Tab",
            kind: "Tab",
            description: "Calculates Cost of Goods Sold, Net Revenue, Gross Profit (₹), and Gross Margin % per product/category using your active WAC or FIFO valuation method.",
          },
          {
            name: "6. Waste Tab",
            kind: "Tab",
            description: "Quantifies total shrinkage & spoilage units and cost impact (₹) broken down by reason (Expired, Damaged, Lost, Theft, Internal Use) so you can plug margin leaks.",
          },
          {
            name: "7. Purchasing Tab",
            kind: "Tab",
            description: "Analyzes total procurement spend by Supplier, PO count, received units, paid vs payable dues, and average landed unit cost.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Raw ledger entries feed Usage, COGS, Turnover, and Waste calculations.",
      },
      {
        direction: "upstream",
        title: "Batch & Expiry Control",
        href: "/inventory/expiry",
        description: "Batch cost layers power True FIFO valuation and expiry waste tracking.",
      },
      {
        direction: "downstream",
        title: "Purchase Orders & RFQs",
        href: "/inventory/purchase-orders",
        description: "Act on Forecast restock needs and Purchasing spend insights.",
      },
      {
        direction: "parallel",
        title: "Inventory Dashboard",
        href: "/inventory/dashboard",
        description: "Quick executive summary with 1-click Draft PO suggestions.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Finance Admin", access: "Full access to all 7 tabs, cost/COGS/margin data, CSV exports, and Valuation Basis settings." },
      { role: "Store / Warehouse Manager", access: "Access to operational tabs (Stock Value, Usage, Turnover, Forecast, Waste) for assigned locations." },
    ],
  },

  /* =========================================================================
   * 12. PURCHASE ORDERS, RFQs & GRN RECEIVING
   * ========================================================================= */
  "purchase-orders": {
    key: "purchase-orders",
    category: "End-to-End Procurement & Vendor Lifecycle",
    title: "Purchase Orders, RFQs & GRN",
    subtitle: "Issue Direct POs or Multi-Supplier RFQs, compare vendor quotes side-by-side, track the 7-stage Admin ↔ Supplier lifecycle live, receive stock via QR/Manual GRN, and settle payments with UTR validation.",
    whyItExists:
      "Procurement in retail breaks down when quotes live in WhatsApp chats, suppliers deliver wrong quantities without verification, and finance pays bills twice. This workspace unifies the entire purchase-to-pay flow—from competitive Multi-Supplier RFQs and Lowest Landed Cost awarding, through QR-verified Goods Receipt Notes (GRN) and 3-Way Invoice Matching, all the way to UTR-validated vendor payout clearance.",
    keyDistinction: {
      heading: "Direct Purchase Order (1 Supplier) vs Multi-Supplier RFQ",
      body: "Use Direct PO when you already know your vendor and negotiated price (e.g., regular dairy/FMCG distributor)—it sends straight to that 1 supplier. Use Multi-Supplier RFQ when buying bulk commodities, seasonal goods, or new lines and you want 2–5 suppliers to submit competitive quotations through their Supplier Portal so you can compare Lowest Landed Cost side-by-side and convert the winner into an official PO in 1 click.",
    },
    whenToUse: [
      "Ordering replenishment stock for a Central Warehouse or directly to a Retail Store (when Direct Store Purchasing is enabled)",
      "Requesting competitive quotes from multiple vendors via Multi-Supplier RFQ and comparing landed prices",
      "Receiving arriving trucks at the warehouse dock by scanning the Supplier's Delivery QR or posting a Manual GRN",
      "Checking 3-Way Invoice Match (PO vs GRN vs Supplier Invoice) and recording NEFT/RTGS/UPI payments with UTR validation",
    ],
    realWorldExample: {
      scenarioTitle: "Multi-Supplier RFQ for 500 Bags of Basmati Rice → QR GRN → UTR Settlement",
      contextBadge: "Procurement · Full 7-Stage Lifecycle",
      story:
        "The buyer creates a Multi-Supplier RFQ for 500 bags of Sona Masoori Rice and invites 3 rice mills. All 3 submit quotes in their Supplier Portal. Opening the 'Compare Quotations' drawer highlights Sri Balaji Agro as 'Lowest Landed Cost' (₹1,185/bag landed); 1 click converts it to PO #PO-2026-089. The supplier confirms the order, sets delivery date, and arrives with the Delivery QR code. The warehouse gatekeeper clicks 'Scan Delivery QR', inspects 498 good bags + 2 torn bags via GRN, verifies 3-Way Invoice Match, and finance records the NEFT payment with the 16-digit UTR.",
      outcome:
        "₹22,500 saved via transparent quote comparison, 498 bags immediately enter live stock & Unbinned Queue with Batch/Expiry recorded, and the PO cleanly closes in Payment Clearance.",
    },
    steps: [
      {
        step: 1,
        title: "Create a Direct PO (1 Supplier) or Multi-Supplier RFQ",
        summary: "Click 'New Purchase Order' (or switch to RFQ tab → 'New Multi-Supplier RFQ'). Select destination Warehouse (or Retail Store if Direct Store Purchasing is enabled), pick supplier(s), and add/scan SKUs with negotiated cost, discount, and GST.",
      },
      {
        step: 2,
        title: "Track the 7-Stage Admin ↔ Supplier Lifecycle",
        summary: "Follow live SSE-synced progress: 1) PO Created → 2) Quotation Sent → 3) Quotation Accepted (Price Locked) → 4) Order Confirmed → 5) Delivery Date Set → 6) Order Delivered (GRN QR) / Partially Received → 7) Payment Clearance.",
      },
      {
        step: 3,
        title: "Compare Quotations & Convert Winner to PO",
        summary: "When multiple quotes arrive, open 'Compare Quotations' to inspect subtotal, tax, lead time, and the automatic 'Lowest Landed Cost' badge—then award/convert with 1 click.",
      },
      {
        step: 4,
        title: "Receive Stock via 'Scan Delivery QR' or Manual GRN",
        summary: "When the supplier delivers, scan their Delivery QR code (or click 'Review GRN & Receive') to verify received qty, damaged qty, Batch #, Mfg Date, and Expiry Date, plus check 3-Way Invoice Match.",
      },
      {
        step: 5,
        title: "Record Payment with Mandatory UTR Validation & Export PDFs",
        summary: "Click 'Record Payment' to settle full or partial due via UPI/NEFT/RTGS/IMPS (with strict UTR reference validation), Cash, or Cheque, and download official PO, Quote, or GRN PDFs anytime.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Purchase Orders List & RFQ Switcher",
        iconKey: "controls",
        items: [
          {
            name: "Purchase Orders | RFQs Tab Switcher",
            kind: "Tab",
            description: "Toggles between active Purchase Orders and Multi-Supplier Request for Quotation (RFQ) tenders.",
          },
          {
            name: "New Purchase Order / New Multi-Supplier RFQ",
            kind: "Button",
            description: "Opens the Purchase Order Editor in Direct PO or Multi-Supplier RFQ creation mode.",
            permission: "Owner / Procurement Manager",
          },
          {
            name: "Scan Delivery QR",
            kind: "Button",
            description: "Opens the camera/scanner modal to read a supplier's Delivery QR token and launch instant GRN verification.",
          },
          {
            name: "Export CSV, Date Range Picker & Live SSE Sync",
            kind: "Filter",
            description: "Filter POs by lifecycle stage tabs, supplier, location, date range, or search—updates automatically via real-time SSE as suppliers respond.",
          },
          {
            name: "Row Quick Actions (View / Quick Receive / Activity Drawer / Email / WhatsApp / PDF / Cancel)",
            kind: "Action",
            description: "Open full PO detail, post quick GRN receipt, inspect audit timeline drawer, notify supplier, or download PO/GRN/Quotation PDFs.",
          },
        ],
      },
      {
        groupTitle: "PO / RFQ Creation Editor",
        iconKey: "modal",
        items: [
          {
            name: "Creation Mode Toggle (Direct PO 1 Supplier vs Multi-Supplier RFQ)",
            kind: "Tab",
            description: "Switch between sending a direct PO to one vendor or inviting multiple competing suppliers to bid on the same line items.",
          },
          {
            name: "Destination Location & Direct Store Purchasing Support",
            kind: "Field",
            description: "Defaults to your Warehouses; also allows ordering directly to Retail Stores when Direct Store Purchasing is enabled in settings.",
          },
          {
            name: "Barcode Scanner & Product Search with Live Stock & Cost",
            kind: "Field",
            description: "Add lines by name, SKU, or barcode scan while editing Qty, Negotiated Unit Cost, Discount (₹ or %), and Tax (Exclusive/Inclusive GST).",
          },
          {
            name: "RFQ Title, Required-By Date & Quote Deadline",
            kind: "Field",
            description: "Sets bidding deadlines and delivery expectations visible to invited vendors in the Supplier Portal.",
          },
        ],
      },
      {
        groupTitle: "PO Detail, Comparison Matrix, GRN & Payments",
        iconKey: "lifecycle",
        items: [
          {
            name: "7-Stage Live Tracking Stepper",
            kind: "Banner",
            description: "Visualizes po_created → quotation_sent → quotation_accepted → order_confirmed → delivery_date_set → order_delivered (GRN QR) / partially_received → payment_clearance.",
          },
          {
            name: "Compare Quotations Matrix Drawer ('Lowest Landed Cost' + 'Convert to PO')",
            kind: "Modal",
            description: "Side-by-side matrix comparing supplier subtotal, GST, landed total, validity, and lead time—highlighting the lowest landed quote for 1-click awarding.",
            permission: "Owner / Procurement Manager",
          },
          {
            name: "Review GRN & Receive + 3-Way Invoice Match",
            kind: "Button",
            description: "Verifies ordered vs physically received vs invoiced quantities, logs batch/expiry dates, and posts stock into the warehouse ledger.",
            permission: "Warehouse Manager / Receiving Staff",
          },
          {
            name: "Record Payment Modal (Mandatory UTR Validation)",
            kind: "Modal",
            description: "Records full or partial vendor payments across UPI, NEFT, RTGS, IMPS, Bank Transfer (requiring valid UTR/transaction reference), Cash, or Cheque.",
            permission: "Owner / Finance Admin",
          },
          {
            name: "Notify Supplier (Email / SMS), Quotations History, PDF & Print",
            kind: "Button",
            description: "Send instant order alerts to supplier contact, review quotation revision history, download official PO/GRN/Quote PDFs, or print.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Suppliers & Vendor Portal",
        href: "/inventory/suppliers",
        description: "Suppliers must be registered here (with Portal logins for quoting & delivery QR).",
      },
      {
        direction: "upstream",
        title: "Inventory Dashboard (Smart Reorder)",
        href: "/inventory/dashboard",
        description: "1-click Draft POs from reorder suggestions appear right here.",
      },
      {
        direction: "downstream",
        title: "Racks & Storage Bins",
        href: "/inventory/bins",
        description: "GRN-received goods flow straight into the Unbinned Put-Away Queue.",
      },
      {
        direction: "downstream",
        title: "Damages & Supplier Returns",
        href: "/inventory/damages",
        description: "Claim damaged/defective GRN deliveries for a Debit Note or Replacement.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Procurement Manager", access: "Create Direct POs & RFQs, compare/award quotes, approve GRN, record UTR payments, and cancel orders." },
      { role: "Warehouse / Receiving Manager", access: "Scan Delivery QR, verify physical GRN receipt, inspect 3-way match, and download challan/GRN PDFs." },
      { role: "Supplier (Supplier Portal)", access: "Isolated vendor workspace to submit quotes, confirm POs, set delivery dates, and generate Delivery GRN QR." },
    ],
  },

  /* =========================================================================
   * 13. DAMAGES, SPOILAGE & SUPPLIER RETURNS
   * ========================================================================= */
  damages: {
    key: "damages",
    category: "Claims, Debit Notes & Spoilage Studio",
    title: "Damages & Supplier Returns",
    subtitle: "2-mode studio for PO-driven Supplier Returns (auto-issuing Debit Notes or Replacement claims from GRN batches) and In-Store Non-PO Spoilage write-offs.",
    whyItExists:
      "Not all damaged stock is your store's financial loss. If a vendor delivered leaky oil cans or crushed cereal boxes, you deserve a Debit Note reducing what you owe them—or free replacement units. Conversely, if a customer drops a jar in-store, that's internal spoilage. This 2-mode studio keeps supplier claims and internal spoilage strictly separated so you recover every rupee owed by vendors without corrupting your stock ledger.",
    keyDistinction: {
      heading: "Mode 1 (PO Supplier Return / Replacement) vs Mode 2 (In-Store Spoilage)",
      body: "Use Mode 1 when damage is tied to a delivered Purchase Order: pick the PO, enter damaged qty on exact GRN batch lines (clamped to claimable qty), and pick 'Return to Supplier — Debit Note' (automatically reduces your PO payable balance!) or 'Request Replacement'. Use Mode 2 when stock broke or spoiled on your own shop floor without a supplier fault.",
    },
    whenToUse: [
      "When damaged, leaking, or near-expiry items are discovered after accepting a Supplier PO / GRN",
      "When issuing a formal Return Debit Note that automatically lowers your pending payable to that supplier",
      "When tracking damaged goods handed back to a vendor's van ('Dispatched Back' → 'Resolved')",
      "When logging shop-floor breakage, pest damage, or non-PO spoilage cleanly into a segregated damaged bucket",
    ],
    realWorldExample: {
      scenarioTitle: "Claiming 6 Crushed Oil Tins Against PO #PO-1042 via Debit Note",
      contextBadge: "Warehouse QA · Supplier Debit Note Recovery",
      story:
        "During rack put-away, staff discover 6 tins of 'Freedom Sunflower Oil 5L' from Batch #FR-221 are dented and leaking. The manager opens Damages & Returns → 'Create Damage' → Mode 1 ('Supplier PO Return / Replacement'), selects PO #PO-1042, and sees exact GRN delivered lines with Claimable Qty = 50. They enter Damaged Qty = 6, choose 'Return to Supplier — Debit Note', keep 'Segregate damaged stock now' checked, and submit.",
      outcome:
        "6 tins immediately leave sellable stock into the damaged condition bucket, a formal Debit Note is generated reducing the payable due on PO #PO-1042 by ₹4,680, and when the vendor van collects them, status moves cleanly from Pending → Dispatched Back → Resolved.",
    },
    steps: [
      {
        step: 1,
        title: "Switch to 'Create Damage' & Choose Your Mode",
        summary: "Pick Mode 1 ('Supplier PO Return / Replacement') for vendor-attributable claims, or Mode 2 ('In-Store Spoilage / Non-PO Damage') for internal breakage/expiry write-offs.",
      },
      {
        step: 2,
        title: "Select Delivered PO (Mode 1) or Location & SKU (Mode 2)",
        summary: "In Mode 1, choosing a delivered PO auto-fills Warehouse & Supplier badges and loads every GRN-received item, Batch #, GRN #, Delivered Qty, Already Claimed, and Claimable Qty.",
      },
      {
        step: 3,
        title: "Choose Resolution & Segregation Policy",
        summary: "For PO claims, select 'Return to Supplier — Debit Note' (auto-reduces PO due) or 'Request Replacement'. Keep 'Segregate damaged stock now' checked if units haven't yet been separated from sellable stock.",
      },
      {
        step: 4,
        title: "Enter Damaged Qty, Reason & Submit Claim",
        summary: "Enter affected quantities (automatically clamped to Claimable Qty to prevent double-claiming), add clear notes, and submit.",
      },
      {
        step: 5,
        title: "Track Lifecycle Under 'All Damages'",
        summary: "Progress each claim cleanly through Approved / Dispatched Back / Resolved (or Reject invalid claims) with real-time SSE updates.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Workspace Header & 2-Mode Studio Switcher",
        iconKey: "controls",
        items: [
          {
            name: "All Damages | Create Damage Tab Switch",
            kind: "Tab",
            description: "Switches between the claims register/lifecycle tracker and the 2-mode Damage Claim creation studio.",
          },
          {
            name: "Mode 1: Supplier PO Return / Replacement",
            kind: "Tab",
            description: "Links claims directly to a delivered Purchase Order and its GRN batches so Debit Notes auto-adjust vendor payables.",
          },
          {
            name: "Mode 2: In-Store Spoilage / Non-PO Damage",
            kind: "Tab",
            description: "Records internal breakage, shelf spoilage, or shrinkage at any Store or Warehouse without requiring a supplier PO.",
          },
          {
            name: "Refresh & Live SSE Updates",
            kind: "Button",
            description: "Keeps claims, debit note numbers, and supplier resolution statuses synced in real time.",
          },
        ],
      },
      {
        groupTitle: "Mode 1 PO Claim Controls & Safeguards",
        iconKey: "modal",
        items: [
          {
            name: "Delivered PO Search & Dropdown",
            kind: "Field",
            description: "Filters eligible delivered/received POs by PO #, supplier, or warehouse and loads their exact GRN lines + batch numbers.",
          },
          {
            name: "Resolution Radio (Return to Supplier — Debit Note vs Request Replacement)",
            kind: "Toggle",
            description: "Debit Note automatically lowers the payable balance on that PO/supplier ledger; Replacement tracks incoming free replacement units.",
          },
          {
            name: "Segregate Damaged Stock Now Checkbox",
            kind: "Toggle",
            description: "Immediately moves claimed units out of sellable stock into the damaged condition bucket so POS/Online cannot accidentally sell damaged items.",
          },
          {
            name: "Claimable Qty Guardrail (Delivered − Already Claimed)",
            kind: "Column",
            description: "Prevents claiming more units than were actually received on that GRN batch.",
          },
        ],
      },
      {
        groupTitle: "All Damages Register & Lifecycle Actions",
        iconKey: "lifecycle",
        items: [
          {
            name: "Status, Type, Date Range & Search Filters",
            kind: "Filter",
            description: "Filter claims by status, PO/return number, debit note #, supplier, or date window.",
          },
          {
            name: "Workflow Actions (Reject / Dispatched Back / Resolved)",
            kind: "Action",
            description: "Advances claims when stock is physically handed back to the vendor truck ('Dispatched Back') and settled ('Resolved'), or rejects mistaken claims.",
            permission: "Owner / Warehouse or Procurement Manager",
          },
          {
            name: "Debit Note Number & Linked PO Badges",
            kind: "Column",
            description: "Displays generated Debit Note # and links directly back to the parent Purchase Order and Supplier Ledger.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Purchase Orders & GRN",
        href: "/inventory/purchase-orders",
        description: "Delivered GRN lines populate Mode 1 claims, and Return Debit Notes reduce PO dues automatically.",
      },
      {
        direction: "upstream",
        title: "Batch & Expiry Control",
        href: "/inventory/expiry",
        description: "Clicking 'Return to Supplier' on any near-expiry or recalled batch opens this studio pre-filled.",
      },
      {
        direction: "downstream",
        title: "Suppliers & Payables Ledger",
        href: "/inventory/suppliers",
        description: "Approved Return Debit Notes immediately reduce the supplier's Outstanding Due balance.",
      },
      {
        direction: "downstream",
        title: "Inventory Analytics (Waste Tab)",
        href: "/inventory/reports",
        description: "In-Store Spoilage entries automatically appear in Waste & Shrinkage cost analytics.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Procurement Manager", access: "Create PO returns & spoilage claims, issue Debit Notes, and mark claims Dispatched Back, Resolved, or Rejected." },
      { role: "Warehouse / Store Manager", access: "Log GRN/in-store damage claims, segregate stock, and mark returns dispatched back to vendor trucks." },
      { role: "Inventory Clerk", access: "Draft damage reports for manager approval." },
    ],
  },

  /* =========================================================================
   * 14. SUPPLIERS, PORTAL LOGINS & PAYABLES
   * ========================================================================= */
  suppliers: {
    key: "suppliers",
    category: "Vendor Onboarding, Portal & Payables",
    title: "Suppliers & Payables",
    subtitle: "Onboard vendors with instant Supplier Portal logins & granular permissions, verify Bank/UPI KYC, manage product mappings, and settle payables with UTR-validated payouts.",
    whyItExists:
      "Managing vendor phone numbers in notebooks, chasing quotations on chat, and losing track of how much you still owe each distributor creates costly accounting disputes. The Suppliers workspace pairs a complete KYC & Bank directory with an authenticated Supplier Portal (where vendors quote and ship inside a locked workspace) plus a dedicated Payables & Payouts desk with 1-click FIFO or PO-allocated settlement.",
    keyDistinction: {
      heading: "Authenticated Supplier Portal (Locked Workspace)",
      body: "When 'Create Supplier Portal Login' is enabled, your vendor can sign in at /login using their Phone or Email + Password. They ONLY see their own RFQs, Purchase Orders, Quotations, and Delivery QR tools—they can never see your retail sales, other suppliers' prices, or internal store stock. You control exact permissions per vendor via the Shield icon.",
    },
    whenToUse: [
      "When onboarding a new FMCG distributor, wholesaler, or farm vendor with GSTIN, Bank A/c, IFSC, and UPI KYC",
      "When creating or resetting a vendor's Supplier Portal login credentials and fine-tuning their portal permissions",
      "Every week during vendor payout runs using the 'Payables & Payouts' tab to clear outstanding dues",
      "When reviewing a vendor's complete 360° Ledger (every PO, GRN, Debit Note, and Payment UTR)",
    ],
    realWorldExample: {
      scenarioTitle: "Onboarding Metro Dairy & Running Friday Payables Settlement",
      contextBadge: "Vendor Finance · Portal + Bank Payout",
      story:
        "The owner clicks 'Add Supplier' to register 'Metro Dairy Distributors' with GSTIN, Bank Account, IFSC, UPI ID, and Portal Login enabled so Metro Dairy can submit quotes and generate GRN Delivery QR codes directly. On Friday, finance switches to the 'Payables & Payouts' tab, sees Total Outstanding Payables = ₹1,42,500 across 4 suppliers, clicks 'Pay Now' on Metro Dairy (₹48,000 due), selects NEFT, enters the bank UTR, and saves.",
      outcome:
        "Metro Dairy's balance drops to ₹0 immediately across their 360° Supplier Ledger and underlying POs (allocated FIFO or to specific POs), and the vendor sees the settlement confirmation inside their portal.",
    },
    steps: [
      {
        step: 1,
        title: "Register Supplier with Contact, KYC & Bank/UPI Details",
        summary: "Click 'Add Supplier' and enter Name, Contact, Phone/Email, GSTIN/PAN, Payment Terms, Lead Time, MOQ, and Bank Account / IFSC / UPI ID (required for electronic payouts).",
      },
      {
        step: 2,
        title: "Enable Supplier Portal Login & Permissions",
        summary: "Keep 'Create Portal Login' enabled so the vendor can quote RFQs and dispatch GRN QRs in their locked workspace. Use the Permissions Shield modal on any row to grant or revoke specific portal abilities.",
      },
      {
        step: 3,
        title: "Review KYC Status, Portal Access & Product Mappings",
        summary: "Scan the Suppliers Directory for 'Verified' vs 'Incomplete' KYC badges, active Portal Login badges, PO counts, and click the Eye icon to open any Supplier's 360° Ledger & Product Mappings.",
      },
      {
        step: 4,
        title: "Switch to 'Payables & Payouts' for Vendor Settlement",
        summary: "Review Total Outstanding Payables, Suppliers With Due Balance, and Total Paid All-Time KPIs, then filter unpaid vendors cleanly.",
      },
      {
        step: 5,
        title: "Click 'Pay' / 'Pay Now' to Record Bank/UPI Payout with UTR",
        summary: "Open the Record Bank Payout modal, choose amount, payment mode (UPI, NEFT, RTGS, IMPS, Bank Transfer, Cash, or Cheque), enter mandatory UTR for electronic transfers, and post settlement (allocated FIFO across open POs).",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header & Workspace Navigation Tabs",
        iconKey: "controls",
        items: [
          {
            name: "Add Supplier",
            kind: "Button",
            description: "Opens the supplier onboarding modal with Contact, Active status, Portal Login credentials (default ON), KYC (GSTIN/PAN), Payment Terms, Lead Time, and Bank/UPI details.",
            permission: "Owner / Procurement Manager",
          },
          {
            name: "Suppliers Directory Tab",
            kind: "Tab",
            description: "Master list of all Active and Inactive vendors with search (name, phone, email, GSTIN), Portal Access badge, KYC Verified badge, PO counts, and Due balances.",
          },
          {
            name: "Payables & Payouts Tab",
            kind: "Tab",
            description: "Dedicated accounts-payable desk with 3 financial KPI cards (Total Outstanding Payables, Suppliers With Due Balance, Total Paid All-Time) and 1-click settlement table.",
          },
          {
            name: "Quick Links (Supplier Dashboard / Supplier Orders / Quotations)",
            kind: "Action",
            description: "Jumps directly to supplier-wide procurement views (/suppliers/dashboard, /suppliers/orders, /suppliers/quotations).",
          },
        ],
      },
      {
        groupTitle: "Directory Row Actions & Vendor Controls",
        iconKey: "actions",
        items: [
          {
            name: "1-Click Pay (₹) / Pay Now Button",
            kind: "Button",
            description: "Appears whenever a supplier has Outstanding Due > ₹0 and opens the Record Bank Payout modal pre-filled with their exact due balance.",
            permission: "Owner / Finance Admin",
          },
          {
            name: "Supplier 360° Ledger (Eye Icon / Supplier Name)",
            kind: "Action",
            description: "Opens /suppliers/[id] showing full PO history, GRN receipts, Return Debit Notes, Product Mappings, Bank/KYC profile, and complete payment statement.",
          },
          {
            name: "Edit Supplier & Credentials (Pencil Icon)",
            kind: "Modal",
            description: "Updates contact info, Bank/UPI KYC, payment terms, active status, or resets Supplier Portal password.",
            permission: "Owner / Procurement Manager",
          },
          {
            name: "Portal Permissions Modal (Shield Icon)",
            kind: "Modal",
            description: "Fine-tunes exactly what this supplier is permitted to view or submit inside their locked Supplier Portal workspace.",
            permission: "Owner / Admin",
          },
          {
            name: "Delete / Deactivate Supplier",
            kind: "Action",
            description: "Safely removes an unused vendor or marks a historical vendor Inactive while preserving past POs and accounting ledgers.",
            permission: "Owner / Admin",
          },
        ],
      },
      {
        groupTitle: "Record Bank Payout Modal",
        iconKey: "modal",
        items: [
          {
            name: "Payout Amount (₹) & FIFO / PO Allocation",
            kind: "Field",
            description: "Defaults to full Outstanding Due (editable for partial payouts) and settles oldest unpaid POs cleanly via FIFO or targeted allocation.",
          },
          {
            name: "Payment Mode (UPI / NEFT / RTGS / IMPS / Bank Transfer / Cash / Cheque)",
            kind: "Field",
            description: "Checks whether the supplier has verified Bank/UPI details on file before allowing electronic settlement modes.",
          },
          {
            name: "Mandatory UTR / Transaction Reference Validation",
            kind: "Field",
            description: "Enforces a valid bank UTR or UPI reference number for all electronic payout modes to eliminate unverified or duplicate payouts.",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "downstream",
        title: "Purchase Orders & Multi-Supplier RFQs",
        href: "/inventory/purchase-orders",
        description: "Registered suppliers appear in Direct PO & RFQ vendor pickers.",
      },
      {
        direction: "downstream",
        title: "Damages & Supplier Returns",
        href: "/inventory/damages",
        description: "Return Debit Notes automatically credit and reduce supplier payables here.",
      },
      {
        direction: "downstream",
        title: "Inventory Reports (Purchasing Tab)",
        href: "/inventory/reports",
        description: "Track cumulative vendor spend, PO counts, and landed pricing trends.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Onboard/edit/deactivate suppliers, manage Portal permissions, configure Bank/UPI KYC, and record vendor payouts." },
      { role: "Procurement Manager", access: "Onboard suppliers, update catalog mappings, and review supplier ledgers." },
      { role: "Finance Admin", access: "Full access to Payables & Payouts desk and UTR-validated settlement posting." },
    ],
  },

  /* =========================================================================
   * 15. OPENING STOCK BULK EXCEL IMPORTER
   * ========================================================================= */
  "opening-stock": {
    key: "opening-stock",
    category: "Day-1 Migration & Bulk Stock Onboarding",
    title: "Opening Stock Importer",
    subtitle: "Bulk-import initial Day-1 stock balances (Single or Variant SKUs, optional unit costs, batches, expiry dates, and bin codes) via Excel with dry-run validation and audited ledger reversal.",
    whyItExists:
      "When migrating an existing supermarket or warehouse onto SelfX—or launching a brand-new branch with 2,000 products already sitting on shelves—typing stock counts one SKU at a time takes days. The Opening Stock Importer lets you upload a single Excel (.xlsx) or CSV spreadsheet, dry-run validate every single row before touching live balances, and even reverse an entire batch cleanly with compensating ledger entries if someone uploaded the wrong sheet.",
    keyDistinction: {
      heading: "Opening Stock Is for Day-1 Balances Only (Not Daily Receiving)",
      body: "Use Opening Stock ONLY once per warehouse/SKU to establish starting balances. Products must already exist in the catalog first, and double-import protection blocks accidentally importing the same SKU twice into the same warehouse (unless an Owner explicitly checks 'Allow Owner override'). Ongoing stock deliveries must always enter via Purchase Order GRN or Stock Transfer.",
    },
    whenToUse: [
      "Day-1 onboarding when moving an existing store or warehouse from Tally/Excel/legacy POS onto SelfX",
      "Opening a new retail branch or dark store with pre-counted initial stock",
      "Uploading initial variant matrix stock (sizes/colors) with optional unit costs, Batch #, Expiry Date, and Bin Code",
      "Cleanly reversing a mistaken bulk import via compensating 'opening_reversal' entries without corrupting audit logs",
    ],
    realWorldExample: {
      scenarioTitle: "Loading 1,850 Existing SKUs for a New Franchise Store in 3 Minutes",
      contextBadge: "Store Launch · Excel Dry-Run & Import",
      story:
        "A franchisee downloads the 'Single Products' example .xlsx template, fills in 1,850 product_code, qty, unit_cost, batch_number, and expiry_date rows, picks 'Gachibowli Store' as Target Location, selects Error Policy = 'All-or-nothing (strict)', and clicks 'Preview & Validate'. The Dry-Run Preview flags 3 typos in SKU codes. They click 'Download Error Report (.xlsx)', fix the 3 codes in 30 seconds, re-validate (1,850/1,850 Valid), and click 'Import now'.",
      outcome:
        "All 1,850 opening balances and expiry batches post atomically with immutable 'opening' ledger entries—and if anyone realizes later it belonged to a different warehouse, the Owner can click 'Reverse' with a reason to unwind every row cleanly.",
    },
    steps: [
      {
        step: 1,
        title: "Choose Single vs Variant Mode & Download Example (.xlsx)",
        summary: "Pick 'Single Products' (uses product_code) or 'Variant Products' (uses variant_code), then click 'Download example (.xlsx)' to get the exact formatted template.",
      },
      {
        step: 2,
        title: "Select Target Warehouse / Store & Error Policy",
        summary: "Choose the exact destination location and pick 'All-or-nothing (strict — recommended)' or 'Skip invalid rows & download error sheet'.",
      },
      {
        step: 3,
        title: "Upload Spreadsheet & Click 'Preview & Validate'",
        summary: "Drag-and-drop your .xlsx or .csv file (up to 20 MB / 10,000 rows) and run Dry-Run Validation. Zero live stock changes happen during preview—review valid/invalid row details and download the Error Report if any row fails.",
      },
      {
        step: 4,
        title: "Click 'Import now' to Post Opening Ledger Entries",
        summary: "Once validated, commit the batch. Every valid row writes an immutable 'opening' entry in Stock Movements (plus optional Batch/Expiry and Bin placement).",
      },
      {
        step: 5,
        title: "Audit Import History & Audited Rollback ('Reverse')",
        summary: "Track every past upload under 'Import History & Ledger Reversals'. If a wrong sheet was committed, click 'Reverse' and supply a mandatory reason (≥ 3 characters) to post compensating 'opening_reversal' entries.",
      },
    ],
    optionGroups: [
      {
        groupTitle: "Header, Mode Tabs & Template Tools",
        iconKey: "controls",
        items: [
          {
            name: "Download example (.xlsx)",
            kind: "Button",
            description: "Downloads a ready-to-fill Excel template matching your active tab (Single or Variant) and enabled Batch/Expiry columns.",
          },
          {
            name: "Single Products vs Variant Products Tabs",
            kind: "Tab",
            description: "Switches expected identifier column between product_code* (standard SKUs) and variant_code* (size/color variant matrix SKUs).",
          },
          {
            name: "Back to Products",
            kind: "Button",
            description: "Returns to /products if you need to create missing catalog items before importing their opening stock.",
          },
          {
            name: "Expected File Format Reference Card",
            kind: "Banner",
            description: "Shows required columns (product_code*/variant_code*, qty*) and supported optional columns (unit_cost, batch_number, expiry_date YYYY-MM-DD, bin_code) plus duplicate protection rules.",
          },
        ],
      },
      {
        groupTitle: "Upload, Policy & Dry-Run Validation Controls",
        iconKey: "filters",
        items: [
          {
            name: "Target Warehouse / Location Selector",
            kind: "Field",
            description: "Determines which exact Store, Warehouse, or In-Store Backroom receives all stock from this sheet.",
          },
          {
            name: "Error Policy Selector (All-or-nothing vs Skip invalid rows)",
            kind: "Field",
            description: "'All-or-nothing' blocks commit until every single row is 100% clean; 'Skip invalid rows' lets valid rows post while giving you an Excel sheet of failed rows to fix later.",
          },
          {
            name: "Allow Owner Override Checkbox",
            kind: "Toggle",
            description: "Owner-only safeguard permitting additional opening entries on SKUs that already have opening stock in that location.",
            permission: "Owner only",
          },
          {
            name: "Drag-and-Drop .xlsx / .csv Zone",
            kind: "Field",
            description: "Accepts Excel (.xlsx) or CSV up to 20 MB and 10,000 rows per batch.",
          },
          {
            name: "Preview & Validate / Import now / Reset Buttons",
            kind: "Button",
            description: "Runs non-destructive Dry-Run validation first, enables 'Import now' only after validation passes, or resets the form cleanly.",
          },
          {
            name: "Dry-Run Validation Preview & Download Error Report (.xlsx)",
            kind: "Banner",
            description: "Displays row-by-row Valid/Invalid status, total qty, error messages, and a 1-click downloadable Error Report Excel sheet.",
          },
        ],
      },
      {
        groupTitle: "Import History & Audited Reversal Rollback",
        iconKey: "compliance",
        items: [
          {
            name: "Import History & Ledger Reversals Table",
            kind: "Column",
            description: "Tracks filename, type, policy, target warehouse, imported/failed row counts, total qty, status (completed/reversed/queued), actor, and timestamp.",
          },
          {
            name: "Errors Download Link",
            kind: "Action",
            description: "Re-downloads the failed-row Excel report for any past partial import.",
          },
          {
            name: "Reverse Modal (Audited Rollback requiring ≥ 3 char reason)",
            kind: "Modal",
            description: "Posts compensating negative 'opening_reversal' ledger entries for every row in a completed import while keeping original ledger records 100% immutable. Requires a mandatory reversal reason (at least 3 characters).",
            permission: "Owner / Admin",
          },
        ],
      },
    ],
    connectedFlows: [
      {
        direction: "upstream",
        title: "Inventory Items (Catalog)",
        href: "/inventory/items",
        description: "Ensure product codes / variant codes exist in the system before uploading.",
      },
      {
        direction: "downstream",
        title: "Stock Movements Ledger",
        href: "/inventory/movements",
        description: "Every imported row writes an immutable 'opening' (or 'opening_reversal') entry here.",
      },
      {
        direction: "downstream",
        title: "Live Stock & Valuation",
        href: "/stock",
        description: "Verify uploaded balances, cost valuation, and reorder alerts immediately after commit.",
      },
      {
        direction: "downstream",
        title: "Batch & Expiry Control",
        href: "/inventory/expiry",
        description: "Rows uploaded with batch_number and expiry_date automatically appear as FEFO lots here.",
      },
    ],
    rbacSummary: [
      { role: "Owner / Admin", access: "Full access to preview, commit, Allow Owner Override, and audited Reverse rollback." },
      { role: "Warehouse / Catalog Manager", access: "Preview & commit initial opening stock sheets for assigned warehouses (double-import guarded)." },
    ],
  },
};
