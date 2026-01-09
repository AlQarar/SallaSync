function initCompletedOrdersReport() {
    console.log("Starting initCompletedOrdersReport (Updated API + Delivery Duration)...");

    // --- 💡 Helper to format date for inputs yyyy-mm-dd ---
    function formatDateForInput(date) {
        const y = date.getFullYear();
        const m = (date.getMonth() + 1).toString().padStart(2, "0");
        const d = date.getDate().toString().padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    // ✅ دالة تنسيق التاريخ للـ API (DD-MMM-YYYY)
    function formatDateForApi(dateStr) {
        if (!dateStr) return "";
        const [year, month, day] = dateStr.split("-");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthIndex = parseInt(month, 10) - 1;
        return `${day}-${months[monthIndex]}-${year}`;
    }

    // توحيد النصوص
    const normalize = (str) => (str || "").toLowerCase().replace(/[أإآ]/g, "ا").trim();

    const messageArea = document.getElementById("co-message-area");
    const carrierSelect = document.getElementById("co-carrier-select");
    const dateFromInput = document.getElementById("co-date-from");
    const dateToInput = document.getElementById("co-date-to");

    // set default dates
    if (dateToInput && dateFromInput) {
        const today = new Date();
        const sevenAgo = new Date();
        sevenAgo.setDate(today.getDate() - 7);
        dateToInput.value = formatDateForInput(today);
        dateFromInput.value = formatDateForInput(sevenAgo);
    }

    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email");
    if (!userEmail) {
        if (messageArea) messageArea.innerHTML = "❌ لم يتم العثور على بريد المستخدم.";
        return;
    }

    // 🔥 دالة الجلب الجديدة (تستخدم API السيرفر مع Pagination Loop)
    async function fetchAllOrdersFromNewApi(email, startDate, endDate, courierName) {
        let allOrders = [];
        let pageNumber = 1;
        const pageSize = 200; 
        let totalPages = 1;

        if (!email) throw new Error("لم يتم العثور على البريد الإلكتروني.");

        const formattedStart = formatDateForApi(startDate);
        const formattedEnd = formatDateForApi(endDate);
        
        let courierValue = "";
        if (courierName && courierName !== "all") {
            courierValue = courierName;
        }
        const courierParam = `&CourierName=${encodeURIComponent(courierValue)}`;

        try {
            do {
                const url = `https://sala.runasp.net/api/Orders/getStoreOrders?email=${encodeURIComponent(email)}&FromDate=${formattedStart}&ToDate=${formattedEnd}${courierParam}&PageNumber=${pageNumber}&PageSize=${pageSize}`;
                
                console.log(`Completed Orders Fetching Page ${pageNumber}:`, url); 

                const res = await fetch(url, { headers: { accept: "text/plain" } });
                
                if (!res.ok) {
                    const errorText = await res.text();
                    console.error("Server Error:", errorText);
                    throw new Error(`فشل الجلب (${res.status}) - ${errorText}`);
                }

                const responseData = await res.json();
                
                if (responseData.data && Array.isArray(responseData.data)) {
                    allOrders = allOrders.concat(responseData.data);
                }

                totalPages = responseData.totalPages || 1;
                
                if (messageArea) {
                    messageArea.innerHTML = `⏳ جاري جلب البيانات... (الصفحة ${pageNumber} من ${totalPages})`;
                }

                pageNumber++;

            } while (pageNumber <= totalPages);

            return allOrders;

        } catch (error) {
            console.error("Error fetching orders from new API:", error);
            throw error;
        }
    }

    const generateBtn = document.getElementById("co-generate-report-btn");
    if (generateBtn) {
        generateBtn.addEventListener("click", async () => {
            const dateFromValue = dateFromInput.value;
            const dateToValue = dateToInput.value;
            // الـ API يتكفل بفلترة الكورير، نرسل القيمة كما هي (أو فارغة للكل)
            let selectedCarrier = carrierSelect.value.trim();
            if (selectedCarrier === "all") selectedCarrier = "";

            const resultsContainer = document.getElementById("co-results-container");
            const completedCountEl = document.getElementById("co-completed-orders-count");
            const avgDeliveryEl = document.getElementById("co-average-delivery-time");
            const ordersTableContainer = document.getElementById("co-orders-table-container");
            const ordersTableBody = document.getElementById("co-orders-table-body");

            if (!dateFromValue || !dateToValue) {
                messageArea.innerHTML = "⚠️ يرجى تحديد التواريخ.";
                return;
            }

            messageArea.innerHTML = "⏳ جاري تحميل الطلبات...";
            resultsContainer.classList.add("hidden");
            ordersTableContainer.classList.add("hidden");
            ordersTableBody.innerHTML = "";

            try {
                // 1. جلب البيانات من السيرفر (مفلترة بالتاريخ والشركة)
                const allOrders = await fetchAllOrdersFromNewApi(userEmail, dateFromValue, dateToValue, selectedCarrier);
                
                let allDelivered = [];

                // 2. الفلترة حسب الحالة وحساب المدة
                allOrders.forEach(order => {
                    const status = normalize(order.statusSlug) || normalize(order.status);
                    
                    // نقبل "delivered" أو "completed" أو المسميات العربية
                    const isDelivered = status.includes("delivered") || 
                                      status.includes("completed") || 
                                      status === "تم التوصيل" || 
                                      status === "تم التنفيذ";

                    if (!isDelivered) return;

                    // استخراج التواريخ
                    const orderDateRaw = order.orderDate || order.date;
                    const deliveredAtRaw = order.deliveredAt; // تأكد أن الـ API يعيد هذا الحقل

                    if (!orderDateRaw || !deliveredAtRaw) return; // لا يمكن الحساب بدون تاريخين

                    const orderDate = new Date(orderDateRaw);
                    const deliveredDate = new Date(deliveredAtRaw);

                    // حساب الفرق بالأيام
                    const diffDays = Math.max(0, Math.floor((deliveredDate - orderDate) / (1000 * 60 * 60 * 24)));

                    order.deliveryDateObj = deliveredDate; // للحفظ ككائن
                    order.deliveryDuration = diffDays;
                    
                    allDelivered.push(order);
                });

                if (allDelivered.length === 0) {
                    messageArea.innerHTML = "⚠️ لا توجد طلبات منتهية (مسلمة) في هذه الفترة.";
                    return;
                }

                // 3. حساب المتوسط
                const totalDays = allDelivered.reduce((sum, order) => sum + order.deliveryDuration, 0);
                const avgDelivery = (totalDays / allDelivered.length).toFixed(2);

                // 4. عرض النتائج
                allDelivered.forEach(order => {
                    const refId = order.sallaReferenceId || order.orderNumber || order.id;
                    const row = `
                        <tr class="bg-white border-b dark:bg-gray-800 dark:border-gray-700">
                            <td class="px-6 py-4">${refId}</td>
                            <td class="px-6 py-4">${order.customerName || "عميل"}</td>
                            <td class="px-6 py-4">${order.courierName || "غير محدد"}</td>
                            <td class="px-6 py-4">${new Date(order.orderDate || order.date).toLocaleDateString("ar-EG")}</td>
                            <td class="px-6 py-4">${order.deliveryDateObj.toLocaleDateString("ar-EG")}</td>
                            <td class="px-6 py-4 font-bold text-green-600">${order.deliveryDuration} يوم</td>
                        </tr>
                    `;
                    ordersTableBody.innerHTML += row;
                });

                completedCountEl.textContent = allDelivered.length;
                avgDeliveryEl.textContent = avgDelivery;

                resultsContainer.classList.remove("hidden");
                ordersTableContainer.classList.remove("hidden");
                messageArea.innerHTML = "";

            } catch (err) {
                console.error(err);
                messageArea.innerHTML = `❌ حدث خطأ: ${err.message}`;
            }
        });
    }
}