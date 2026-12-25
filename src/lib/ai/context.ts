import type { ErpDatabase } from "@/lib/types/erp";

function sumBy<T>(rows: T[], getter: (row: T) => number): number {
  return rows.reduce((acc, row) => acc + (Number(getter(row)) || 0), 0);
}

function fmtMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency || "USD"} ${Math.round(amount).toLocaleString("en-US")}`;
  }
}

export function buildErpChatContext(
  db: ErpDatabase,
  pathname: string,
  userName: string,
  userRole: string
): string {
  const cur = db.company.defaultCurrency || "USD";

  const overdueSales = db.salesInvoices.filter((i) => i.status === "Overdue");
  const unpaidSales = db.salesInvoices.filter((i) => i.status === "Unpaid");
  const paidSales = db.salesInvoices.filter((i) => i.status === "Paid");

  const overduePurchases = db.purchaseInvoices.filter((i) => i.status === "Overdue");
  const unpaidPurchases = db.purchaseInvoices.filter((i) => i.status === "Unpaid");

  const lowStockItems = db.items.filter(
    (i) => i.status === "Low Stock" || i.status === "Out of Stock"
  );

  const openLeaves = db.leaveApplications.filter((l) => l.status === "Open");
  const activeEmployees = db.employees.filter((e) => e.status === "Active");

  const openProjects = db.projects.filter((p) => p.status === "Open");
  const openTasks = db.tasks.filter((t) => t.status !== "Completed");

  const activeWorkOrders = db.workOrders.filter(
    (w) => w.status === "In Process" || w.status === "Not Started"
  );

  const openTickets = db.supportIssues.filter(
    (t) => t.status !== "Closed" && t.status !== "Resolved"
  );
  const urgentTickets = openTickets.filter((t) => t.priority === "Urgent");

  const totalAssetsValue = sumBy(db.assets, (a) => a.currentValue);
  const totalSalesRevenue = sumBy(db.salesInvoices, (i) => i.grandTotal);
  const totalReceivables = sumBy(
    db.salesInvoices.filter((i) => i.status === "Unpaid" || i.status === "Overdue"),
    (i) => i.outstandingAmount
  );
  const totalPayables = sumBy(
    db.purchaseInvoices.filter((i) => i.status === "Unpaid" || i.status === "Overdue"),
    (i) => i.outstandingAmount
  );

  const lines = [
    `Company: ${db.company.name} | Currency: ${cur} | FY: ${db.company.fiscalYearStart} to ${db.company.fiscalYearEnd}`,
    `Current Page: ${pathname} | User: ${userName} (${userRole})`,
    "",
    `Accounting (/accounting):`,
    `- Sales Invoices: ${db.salesInvoices.length} total (${fmtMoney(totalSalesRevenue, cur)} billed); ${paidSales.length} Paid, ${unpaidSales.length} Unpaid, ${overdueSales.length} Overdue. Total AR outstanding: ${fmtMoney(totalReceivables, cur)}.`,
    `- Purchase Invoices: ${db.purchaseInvoices.length} total; ${unpaidPurchases.length} Unpaid, ${overduePurchases.length} Overdue. Total AP outstanding: ${fmtMoney(totalPayables, cur)}.`,
    `- Journal Entries: ${db.journalEntries.length}, Payment Entries: ${db.paymentEntries.length}, Accounts: ${db.accounts.length}.`,
  ];

  if (overdueSales.length > 0) {
    lines.push(
      `- Overdue Sales Invoices: ${overdueSales
        .slice(0, 6)
        .map((i) => `${i.id} (${i.customer}, ${fmtMoney(i.outstandingAmount, cur)}, due ${i.dueDate})`)
        .join("; ")}.`
    );
  }
  if (overduePurchases.length > 0) {
    lines.push(
      `- Overdue Purchase Invoices: ${overduePurchases
        .slice(0, 5)
        .map((i) => `${i.id} (${i.supplier}, ${fmtMoney(i.outstandingAmount, cur)}, due ${i.dueDate})`)
        .join("; ")}.`
    );
  }

  lines.push(
    "",
    `Selling & CRM (/selling): ${db.leads.length} leads, ${db.customers.length} customers, ${db.quotations.length} quotations, ${db.salesOrders.length} sales orders (value ${fmtMoney(sumBy(db.salesOrders, (o) => o.grandTotal), cur)}).`,
    `Buying (/buying): ${db.suppliers.length} suppliers, ${db.materialRequests.length} material requests, ${db.purchaseOrders.length} purchase orders (value ${fmtMoney(sumBy(db.purchaseOrders, (o) => o.grandTotal), cur)}), ${db.purchaseReceipts.length} receipts.`,
    `Stock (/stock): ${db.items.length} items across ${db.warehouses.length} warehouses; ${lowStockItems.length} low/out-of-stock; ${db.stockEntries.length} stock entries; ${db.deliveryNotes.length} delivery notes.`
  );

  if (lowStockItems.length > 0) {
    lines.push(
      `- Low/Out-of-Stock Items: ${lowStockItems
        .slice(0, 8)
        .map((i) => `${i.itemCode} ${i.itemName} (qty ${i.qtyInHand}, reorder ${i.reorderLevel}, ${i.status})`)
        .join("; ")}.`
    );
  }

  lines.push(
    `HR (/hr): ${activeEmployees.length} active employees (of ${db.employees.length}), ${openLeaves.length} open leave applications, ${db.salarySlips.length} salary slips.`,
    `Projects (/projects): ${openProjects.length} open projects (of ${db.projects.length}), ${openTasks.length} incomplete tasks (of ${db.tasks.length}), ${db.timesheets.length} timesheets.`,
    `Manufacturing (/manufacturing): ${db.boms.length} BOMs, ${activeWorkOrders.length} active work orders (of ${db.workOrders.length}), ${db.jobCards.length} job cards.`,
    `Assets (/assets): ${db.assets.length} assets (current value ${fmtMoney(totalAssetsValue, cur)}), ${db.assetMaintenance.length} maintenance schedules.`,
    `Support (/support): ${openTickets.length} open tickets (${urgentTickets.length} urgent), ${db.warrantyClaims.length} warranty claims.`
  );

  if (urgentTickets.length > 0) {
    lines.push(
      `- Urgent Tickets: ${urgentTickets
        .slice(0, 6)
        .map((t) => `${t.id} "${t.subject}" (${t.customer}, SLA ${t.slaStatus})`)
        .join("; ")}.`
    );
  }

  if (openLeaves.length > 0) {
    lines.push(
      `- Pending Leaves: ${openLeaves
        .slice(0, 5)
        .map((l) => `${l.id} ${l.employeeName} (${l.leaveType}, ${l.fromDate} to ${l.toDate})`)
        .join("; ")}.`
    );
  }

  if (openProjects.length > 0) {
    lines.push(
      `- Open Projects: ${openProjects
        .slice(0, 5)
        .map((p) => `${p.id} "${p.projectName}" (${p.progress}% done, budget ${fmtMoney(p.budget, cur)}, spent ${fmtMoney(p.spent, cur)})`)
        .join("; ")}.`
    );
  }

  return lines.join("\n");
}
