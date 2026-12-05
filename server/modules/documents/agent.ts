import "server-only";

import type { AgentView } from "@/server/core/registry";

const KIND = "document kind: sale, customer_return (goods back from a customer), purchase (goods in from a supplier), supplier_return";

export function entries(): AgentView[] {
    return [
        {
            kind: "view",
            name: "v_documents_list",
            description: "One row per posted 1C goods document (sales, returns, purchases) with its number and date: use it to name the documents behind a sales figure. Never sum it for sales totals (month, customer, product): those come from the sales views; the so'm amount of a dollar document here is approximate.",
            columns: { tur: KIND, raqam: "1C document number", sana: "date and time", oy: "month (first day)", kontragent: "customer or supplier", xodim: "responsible employee", summa: "document total in so'm: exact for so'm documents, approximate for dollar ones (the document's own rate)", summa_valyutada: "total in the document's currency" },
        },
        {
            kind: "view",
            name: "v_documents_lines",
            description: "Goods lines of posted 1C documents: product, quantity and amount per document line. Not for sales totals: use the sales views.",
            columns: { tur: KIND, raqam: "1C document number", miqdor: "quantity", summa: "line total in so'm (approximate for dollar documents)", summa_valyutada: "line total in the document's currency" },
        },
        {
            kind: "view",
            name: "v_documents_payments",
            description: "Posted customer payments from 1C (cash and bank) with number and date: the payment history of a customer.",
            columns: { summa: "payment amount in so'm (dollar payments at the rates of their payment lines)", summa_valyutada: "amount in the payment's currency", hujjat_turi: "1C object: cash (ПоступлениеВКассу) or bank (ПоступлениеНаСчет)" },
            permission: "finance",
        },
    ];
}
