function initDelayedOrdersReport() {
    console.log("Starting initDelayedOrdersReport (With Smart Country Filter)...");

    // ✅ تعبئة القيم الافتراضية
    const temInput = document.getElementById("delayTemTanfeez");
    const jariInput = document.getElementById("delayJariTawseel");

    if (temInput) temInput.value = 0;
    if (jariInput) jariInput.value = 4;

    const reportContainer = document.getElementById("main-content");
    if (!reportContainer) {
        console.error("CRITICAL: Main content container #main-content not found.");
        return;
    }

    const salaToken = localStorage.getItem("salla_access_token");
    if (!salaToken) {
        reportContainer.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: لم يتم العثور على توكن سلة.
        يرجى تسجيل الدخول مرة أخرى.</p>`;
        return;
    }
    const token = "Bearer " + salaToken;
    let merchantName = "";

    // الثوابت
    const REPORT_ID_FOR_COLUMNS = 5;
    const MASTER_COLUMN_KEYS = [
        "orderNumber", "status", "orderDate", "lastUpdate", "delayDays",
        "sinceLastUpdate", "policyNumber", "city", "shippingCompany",
        "coverage", "country", "notes",
    ];

    const COLUMN_LABELS = {
        orderNumber: "رقم الطلب",
        status: "الحالة",
        orderDate: "تاريخ الطلب",
        lastUpdate: "تاريخ اخر تحديث",
        delayDays: " الطلب منذ (يوم)",
        sinceLastUpdate: " التحديث منذ (يوم)",
        policyNumber: "رقم البوليصة",
        city: "المدينة",
        shippingCompany: "شركة الشحن",
        coverage: "التغطية",
        country: "الدولة",
        notes: "الملاحظات",
    };

    // ✅ قاموس مرادفات الدول (عربي - إنجليزي - رموز)
    const COUNTRY_VARIANTS = {
        "السعودية": ["السعودية", "المملكة العربية السعودية", "saudi", "ksa", "sa"],
        "الامارات": ["الامارات", "الإمارات", "united arab emirates", "uae", "ae"],
        "الكويت": ["الكويت", "kuwait", "kw"],
        "قطر": ["قطر", "qatar", "qa"],
        "عمان": ["عمان", "oman", "om"],
        "البحرين": ["البحرين", "bahrain", "bh"],
        "مصر": ["مصر", "egypt", "eg"],
        "الاردن": ["الاردن", "الأردن", "jordan", "jo"]
    };

    const COLUMN_ORDER_LS_KEY = "delayedReport_columnOrder_v2";
    let currentColumnOrder = [];
    let columnVisibility = null;
    let isReportGenerated = false;

    // روابط الـ API
    const API_CREATE = "https://sala.runasp.net/api/ShowHideDelayedOrders/CreateDelayedOrderStatus";
    const API_DELETE_BASE = "https://sala.runasp.net/api/ShowHideDelayedOrders/DeleteDelayedOrderStatus";
    const API_GET_HIDDEN_BY_EMAIL = "https://sala.runasp.net/api/ShowHideDelayedOrders/GetDelayedOrdersStatusByEmail";

    const hiddenOrders = new Set();
    const userEmail = localStorage.getItem("user_email") ||
        localStorage.getItem("userEmail") ||
        localStorage.getItem("sala_admin_email") || "";

    // --- دوال مساعدة عامة ---
    function toISODate(d) {
        const dt = new Date(d);
        const yyyy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, "0");
        const dd = String(dt.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }

    // تنسيق التاريخ للـ API (DD-MMM-YYYY)
    function formatDateForApi(dateStr) {
        if (!dateStr) return "";
        const [year, month, day] = dateStr.split("-");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthIndex = parseInt(month, 10) - 1;
        return `${day}-${months[monthIndex]}-${year}`;
    }

    function daysDiff(d1, d2) {
        return Math.floor((new Date(d1) - new Date(d2)) / (1000 * 60 * 60 * 24));
    }

    function norm(s) {
        return (s || "").toString().trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
    }

    function containsLoose(str, sub) {
        return norm(str).includes(norm(sub));
    }

    // ✅ دالة ذكية للتحقق من الدولة
    function checkCountryFilter(orderCountry, filterValue) {
        if (!filterValue || filterValue === "all") return true;
        
        const nOrder = norm(orderCountry);
        const nFilter = norm(filterValue);

        // 1. البحث في القاموس
        // نحاول معرفة أي "مجموعة دول" يقصدها الفلتر
        for (const [key, variants] of Object.entries(COUNTRY_VARIANTS)) {
            // إذا كان الفلتر المختار يطابق مفتاح المجموعة أو أحد متغيراتها
            if (norm(key) === nFilter || variants.some(v => norm(v) === nFilter)) {
                // نتحقق مما إذا كانت دولة الطلب موجودة ضمن متغيرات هذه المجموعة
                // نستخدم includes للتأكد من حالات مثل "Saudi Arabia" تحتوي "Saudi"
                return variants.some(v => nOrder === norm(v) || nOrder.includes(norm(v)));
            }
        }

        // 2. البحث التقليدي (الاحتياطي)
        return nOrder.includes(nFilter);
    }

    function extractDateDay(v) {
        if (!v) return "";
        if (typeof v === "string") return v.split("T")[0] || v.split(" ")[0];
        if (v.date && typeof v.date === "string") return v.date.split(" ")[0];
        return "";
    }

    function esc(v) {
        if (v === null || v === undefined) return "";
        const str = String(v);
        return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    }

    // --- دوال الـ API ---

    async function fetchMerchantInfo() {
        try {
            const infoUrl = `https://api.salla.dev/admin/v2/oauth2/user/info`;
            const res = await fetch(infoUrl, {
                headers: { Authorization: token, Accept: "application/json" },
            });
            if (res.status === 401) throw new Error("Unauthorized");
            const data = await res.json();
            return data?.data?.merchant?.name || "البراند_غير_معروف";
        } catch (e) {
            console.warn("Error fetching merchant info", e);
            return "المتجر";
        }
    }

    async function fetchAllOrdersFromNewApi(email, startDate, endDate, courierName) {
        let allOrders = [];
        let pageNumber = 1;
        const pageSize = 200; 
        let totalPages = 1;

        if (!email) {
            alert("خطأ: لم يتم العثور على البريد الإلكتروني. يرجى التأكد من تسجيل الدخول.");
            throw new Error("Email is missing");
        }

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
                console.log(`Fetching Page ${pageNumber}:`, url);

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
                
                const loadingText = document.querySelector("#loading-status-text");
                if (loadingText) loadingText.innerText = `جاري جلب الصفحة ${pageNumber} من ${totalPages}...`;

                pageNumber++;

            } while (pageNumber <= totalPages);

            return allOrders;

        } catch (error) {
            console.error("Error fetching orders from new API:", error);
            throw error;
        }
    }

    async function fetchCoverageByApi(companyName) {
        if (!companyName) return "غير متاح";
        const targetEmail = localStorage.getItem("sala_admin_email") || userEmail;
        if (!targetEmail) return "غير متاح";
        try {
            const url = `https://sala.runasp.net/api/CompanyReports/GetCoverageByEmailAndCompany?email=${encodeURIComponent(targetEmail)}&companyName=${encodeURIComponent(companyName)}`;
            const res = await fetch(url, { headers: { 'accept': '*/*' } });
            if (!res.ok) return "غير متاح";
            const data = await res.json();
            return data.coverage || "غير متاح";
        } catch (e) {
            console.warn(`Error fetching coverage for ${companyName}`, e);
            return "غير متاح";
        }
    }

    async function fetchNotes(orderNumber) {
        try {
            const res = await fetch(`https://sala.runasp.net/api/DelayedOrderNotes/DelayedOrderId?delayedOrderId=${orderNumber}`);
            if (!res.ok) return [];
            return await res.json();
        } catch (e) {
            console.error("Error fetching notes:", e);
            return [];
        }
    }

    async function saveOrUpdateNote(sallaOrderId, noteValue, createdBy) {
        if (!createdBy) {
            alert("خطأ: لم يتم العثور على بريد المستخدم.");
            return null;
        }
        if (!sallaOrderId) {
             alert("خطأ: لا يوجد معرف SallaOrderId لهذا الطلب.");
             return null;
        }

        try {
            const payload = {
                orderNumber: sallaOrderId.toString(),
                note: noteValue,
                createdBy: createdBy,
            };
            const res = await fetch("https://sala.runasp.net/api/DelayedOrderNotes/AddOrUpdateNote", {
                method: "POST",
                headers: { 
                    "Content-Type": "application/json",
                    "Authorization": token 
                },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                const errorText = await res.text();
                throw new Error(`(${res.status}) ${errorText}`);
            }
            return await res.json();
        } catch (e) {
            console.error("Error saving note:", e);
            alert(`حدث خطأ أثناء حفظ الملاحظة:\n${e.message}`);
            return null;
        }
    }
    // ✅ دالة حذف الملاحظة
    async function deleteNoteByApi(sallaOrderId) {
        if (!sallaOrderId) {
            alert("خطأ: رقم الطلب غير موجود");
            return false;
        }

        try {
            const url = `https://sala.runasp.net/api/DelayedOrderNotes/DeleteByOrderNumber/${sallaOrderId}`;
            
            const res = await fetch(url, {
                method: "DELETE",
                headers: { 
                    "accept": "*/*",
                    // يفضل إرسال التوكن لضمان الصلاحية حتى لو لم يذكر في الـ Curl
                    "Authorization": token 
                }
            });

            if (res.ok) {
                return true;
            } else {
                const errorText = await res.text();
                console.error("خطأ في الحذف:", errorText);
                alert("فشل حذف الملاحظة: " + errorText);
                return false;
            }
        } catch (e) {
            console.error("Exception requesting delete:", e);
            alert("حدث خطأ أثناء الاتصال بالخادم");
            return false;
        }
    }

    // --- دوال إدارة الأعمدة ---
    async function getAdminIdForCurrentUser() {
        try {
            const userEmailLocal = localStorage.getItem("user_email");
            const adminEmail = localStorage.getItem("sala_admin_email");
            if (userEmailLocal && userEmailLocal !== adminEmail) {
                const r = await fetch(`https://sala.runasp.net/api/Account/getAdminByUserEmail/${encodeURIComponent(userEmailLocal)}`);
                if (r.ok) {
                    const admin = await r.json();
                    if (admin && admin.email === userEmailLocal) return { adminId: admin.id || admin.userId, isOwnerAdmin: true };
                    return { adminId: admin && (admin.id || admin.userId), isOwnerAdmin: false };
                }
            }
            if (adminEmail) {
                const idRes = await fetch("https://sala.runasp.net/api/Account/getUserId", {
                    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: adminEmail }),
                });
                if (idRes.ok) {
                    const idData = await idRes.json();
                    return { adminId: idData && idData.userId, isOwnerAdmin: !userEmailLocal || userEmailLocal === adminEmail };
                }
            }
        } catch (e) {}
        return { adminId: null, isOwnerAdmin: false };
    }

    function getColumnOrder() {
        try {
            const saved = localStorage.getItem(COLUMN_ORDER_LS_KEY);
            if (saved) {
                const savedKeys = JSON.parse(saved);
                const validKeys = savedKeys.filter((k) => MASTER_COLUMN_KEYS.includes(k));
                const newKeys = MASTER_COLUMN_KEYS.filter((k) => !validKeys.includes(k));
                return [...validKeys, ...newKeys];
            }
        } catch (e) {}
        return [...MASTER_COLUMN_KEYS];
    }

    async function loadColumnVisibility() {
        try {
            const info = await getAdminIdForCurrentUser();
            const adminId = info.adminId;
            if (!adminId) {
                columnVisibility = Object.fromEntries(MASTER_COLUMN_KEYS.map((k) => [k, true]));
                return;
            }
            const res = await fetch(`https://sala.runasp.net/api/ReportColumnPermissions/GetColumnPermission/${REPORT_ID_FOR_COLUMNS}/${adminId}`);
            if (res.ok) {
                const data = await res.json();
                const vis = (data && data.columnVisibility) || {};
                columnVisibility = Object.fromEntries(MASTER_COLUMN_KEYS.map((k) => [k, vis[k] !== false]));
            } else {
                columnVisibility = Object.fromEntries(MASTER_COLUMN_KEYS.map((k) => [k, true]));
            }
        } catch (e) {
            columnVisibility = Object.fromEntries(MASTER_COLUMN_KEYS.map((k) => [k, true]));
        }
    }

    function renderTableHeader() {
        const thead = reportContainer.querySelector("#reportTable thead tr");
        if (!thead) return 0;
        let visibleColumnCount = 0;
        let html = "";
        for (const key of currentColumnOrder) {
            if (columnVisibility && columnVisibility[key]) {
                html += `<th class="px-4 py-3">${COLUMN_LABELS[key] || key}</th>`;
                visibleColumnCount++;
            }
        }
        thead.innerHTML = html;
        thead.innerHTML += `<th class="px-4 py-3">إظهار الطلب</th>`;
        return visibleColumnCount + 1;
    }

    // --- دوال الإخفاء والإظهار ---
    async function loadHiddenOrders() {
        hiddenOrders.clear();
        if (!userEmail) return;
        try {
            const url = `${API_GET_HIDDEN_BY_EMAIL}/${encodeURIComponent(userEmail)}`;
            const res = await fetch(url);
            if (!res.ok) return;
            const data = await res.json();
            if (Array.isArray(data)) {
                data.forEach((item) => {
                    if (item && item.isHide === false && (item.orderNumber || item.OrderNumber)) {
                        hiddenOrders.add(String(item.orderNumber || item.OrderNumber));
                    }
                });
            }
        } catch (e) { console.warn("loadHiddenOrders error:", e);
        }
    }

    async function persistHide(orderNumber) {
        try {
            await fetch(API_CREATE, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderNumber: String(orderNumber), userEmail: userEmail, isHide: true }),
            });
        } catch (e) {}
    }

    async function persistUnhide(orderNumber) {
        try {
            const deleteUrl = `${API_DELETE_BASE}/${encodeURIComponent(userEmail)}/${encodeURIComponent(orderNumber)}`;
            await fetch(deleteUrl, { method: "DELETE" });
        } catch (e) {}
    }

    function getDelayThresholds() {
        const temInput = document.getElementById("delayTemTanfeez");
        const jariInput = document.getElementById("delayJariTawseel");
        const delayTemTanfeez = temInput && temInput.value !== "0" ? Number(temInput.value) : 0;
        const delayJariTawseel = jariInput && jariInput.value !== "4" ? Number(jariInput.value) : 4;
        return { delayTemTanfeez, delayJariTawseel };
    }

    // =========================================================
    // 🔥 توليد التقرير
    // =========================================================
    async function generateDelayedReport() {
        merchantName = await fetchMerchantInfo();
        const currentVisibleColCount = renderTableHeader();
        const tbody = reportContainer.querySelector("#reportBody");

        tbody.innerHTML = `<tr><td colspan="${currentVisibleColCount}" class="text-center p-5">
            جاري جلب البيانات... <span id="loading-status-text"></span>
        </td></tr>`;
        isReportGenerated = false;

        try {
            const startDate = reportContainer.querySelector("#delayed-startDate").value;
            const endDate = reportContainer.querySelector("#delayed-endDate").value;
            const countryFilter = reportContainer.querySelector("#delayed-countryFilter").value;
            const carrierInput = reportContainer.querySelector("#delayed-carrierFilter");
            
            let selectedCompany = carrierInput ? carrierInput.value.trim() : "all";
            if (selectedCompany === "") selectedCompany = "all";

            if(!startDate || !endDate) {
                 alert("الرجاء اختيار التواريخ");
                 tbody.innerHTML = "";
                 return;
            }

            const todayForCalc = toISODate(new Date());
            const { delayTemTanfeez, delayJariTawseel } = getDelayThresholds();
            
            // استخدام API الجديد
            const allOrders = await fetchAllOrdersFromNewApi(userEmail, startDate, endDate, selectedCompany);
            await loadHiddenOrders();

            let reportRows = [];
            for (const order of allOrders) {
                const refId = String(order.sallaReferenceId || order.orderNumber || order.id);
                const sallaOrderId = order.sallaOrderId || order.id;

                if (hiddenOrders.has(refId)) continue;

                const s = norm(order.status);
                if (s !== norm("تم التنفيذ") && s !== norm("جاري التوصيل")) continue;

                const rawDate = order.orderDate || order.date;
                const orderDateStr = extractDateDay(rawDate);
                
                // ✅ استخدام دالة التحقق الذكية للدولة
                const shipCountry = order.shippingCountry || "";
                if (!checkCountryFilter(shipCountry, countryFilter)) continue;

                let delayDays = daysDiff(todayForCalc, orderDateStr);
                const allowedDays = s === norm("تم التنفيذ") ? delayTemTanfeez : delayJariTawseel;

                if (delayDays >= allowedDays) {
                    const lastUpdateRaw = order.sallaUpdatedAt || order.updated_at || orderDateStr;
                    const lastUpdateDate = extractDateDay(lastUpdateRaw);
                    const courierName = order.courierName || "";

                    reportRows.push({
                        ...order,
                        _refId: refId,
                        _dbId: sallaOrderId, 
                        _delayDays: delayDays,
                        _orderDateStr: orderDateStr,
                        _lastUpdateDate: lastUpdateDate,
                        _courierName: courierName
                    });
                }
            }

            if (reportRows.length === 0) {
                tbody.innerHTML = `<tr><td colspan="${currentVisibleColCount}" class="text-center p-5">لا توجد طلبات متأخرة تطابق معايير البحث.</td></tr>`;
                isReportGenerated = false;
                return;
            }

            tbody.innerHTML = `<tr><td colspan="${currentVisibleColCount}" class="text-center p-5">جاري جلب بيانات التغطية...</td></tr>`;
            const uniqueCouriers = [...new Set(reportRows.map(r => r._courierName).filter(Boolean))];
            const coverageMap = {};
            await Promise.all(uniqueCouriers.map(async (company) => {
                coverageMap[company] = await fetchCoverageByApi(company);
            }));

            tbody.innerHTML = "";
            for (const order of reportRows) {
                const tr = document.createElement("tr");
                tr.className = "bg-white border-b dark:bg-gray-800 dark:border-gray-700";

                const cellByKey = {
                    orderNumber: () => `${order._refId}`,
                    status: () => `${order.status}`,
                    orderDate: () => `${order._orderDateStr}`,
                    lastUpdate: () => `${order._lastUpdateDate}`,
                    delayDays: () => `<span class="font-bold text-red-500">${order._delayDays}</span>`,
                    sinceLastUpdate: () => `${order._lastUpdateDate ? daysDiff(todayForCalc, order._lastUpdateDate) : "-"}`,
                    policyNumber: () => `${order.trackingNumber || "غير متاح"}`,
                    city: () => `${order.shippingCity || "غير متاح"}`,
                    shippingCompany: () => `${order._courierName || "غير متاح"}`,
                    coverage: () => `${coverageMap[order._courierName] || "غير متاح"}`,
                    country: () => `${order.shippingCountry || "غير متاح"}`,
                    notes: () => `
     <div class="flex items-center space-x-1 space-x-reverse">
         <input type="text" class="w-full p-1 border rounded-md dark:bg-gray-700 dark:border-gray-600" 
                id="note_${order._refId}" value="${order.note || ''}" placeholder="ملاحظة..." readonly>

         <button class="bg-blue-500 text-white px-2 py-1 rounded-md text-xs" id="btn_${order._refId}">
             ${order.note ? "تعديل" : "أضف"}
         </button>
         
         <button class="bg-red-500 text-white px-2 py-1 rounded-md text-xs" id="delete_${order._refId}" title="حذف الملاحظة">
             X
         </button>

         <button class="bg-gray-600 text-white px-2 py-1 rounded-md text-xs" id="details_${order._refId}">
             تفاصيل
         </button>
     </div>`,
                };

                let rowHtml = "";
                for (const key of currentColumnOrder) {
                    if (columnVisibility && columnVisibility[key]) {
                        rowHtml += `<td class="px-4 py-3">${cellByKey[key]()}</td>`;
                    }
                }
                tr.innerHTML = rowHtml;
                tr.innerHTML += `<td class="px-4 py-3 text-center"><input type="checkbox" class="show-order-checkbox" data-order="${order._refId}" checked></td>`;
                tbody.appendChild(tr);
                
                if (columnVisibility && columnVisibility.notes) {
                    setupNoteEvents(order._refId, order._dbId);
                }
            }

            setupHideShowEvents(tbody);
            isReportGenerated = true;
            initPagination();

        } catch (error) {
            console.error("Error generating report:", error);
            tbody.innerHTML = `<tr><td colspan="${currentVisibleColCount}" class="text-center p-5 text-red-500">حدث خطأ: ${error.message}</td></tr>`;
            isReportGenerated = false;
        }
    }

async function downloadCSV() {
    if (!isReportGenerated) {
        alert("⚠️ الرجاء توليد التقرير أولاً.");
        return;
    }
    if (!userEmail) {
        alert("خطأ: لم يتم العثور على إيميل المستخدم.");
        return;
    }

    const start = document.getElementById("delayed-startDate").value;
    const end = document.getElementById("delayed-endDate").value;
    const countryFilter = document.getElementById("delayed-countryFilter").value;
    const carrierInput = document.getElementById("delayed-carrierFilter");
    let selectedCompany = carrierInput ? carrierInput.value.trim() : "all";
    if (selectedCompany === "") selectedCompany = "all";

    const { delayTemTanfeez, delayJariTawseel } = getDelayThresholds();
    const visibleColumnKeys = currentColumnOrder.filter((key) => columnVisibility && columnVisibility[key]);
    const headers = visibleColumnKeys.map((key) => COLUMN_LABELS[key] || key);

    const generateBtn = document.querySelector("#delayed-download-csv-btn");
    const originalBtnText = generateBtn ? generateBtn.innerHTML : "";
    if (generateBtn) generateBtn.innerText = "جاري التحضير...";

    try {
        const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end, selectedCompany);
        
        // --- 1. حساب التاريخ والوقت بدقة ---
        const now = new Date();
        const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
        const timeString = now.toLocaleTimeString('en-US', { 
            timeZone: 'Asia/Riyadh',
            hour: '2-digit', 
            minute: '2-digit', 
            hour12: true 
        });
        // دمج التاريخ والوقت للعرض في الترويسة
        const displayDateTime = `${todayStr} | ${timeString}`;


        const ordersToProcess = [];

        for (const order of allOrders) {
            const refId = String(order.sallaReferenceId || order.orderNumber || order.id);
            if (hiddenOrders.has(refId)) continue;

            const s = norm(order.status);
            if (s !== norm("تم التنفيذ") && s !== norm("جاري التوصيل")) continue;

            const rawDate = order.orderDate || order.date;
            const orderDateStr = extractDateDay(rawDate);
            
            const shipCountry = order.shippingCountry || "";
            if (!checkCountryFilter(shipCountry, countryFilter)) continue;

            const courierName = order.courierName || "";
            let delayDays = daysDiff(todayStr, orderDateStr);
            const allowedDays = s === norm("تم التنفيذ") ? delayTemTanfeez : delayJariTawseel;

            if (delayDays >= allowedDays) {
                const lastUpdateRaw = order.sallaUpdatedAt || order.updated_at || orderDateStr;
                order._lastUpdateDate = extractDateDay(lastUpdateRaw);
                order._delayDays = delayDays;
                order._cleanDate = orderDateStr;
                order._cleanCourier = courierName;
                order._refId = refId;
                ordersToProcess.push(order);
            }
        }

        if (ordersToProcess.length === 0) {
            alert("⚠️ لا توجد طلبات عملاء تطابق الفلاتر المحددة.");
            if (generateBtn) generateBtn.innerHTML = originalBtnText;
            return;
        }

        const uniqueCouriers = [...new Set(ordersToProcess.map(o => o._cleanCourier).filter(Boolean))];
        const csvCoverageMap = {};
        await Promise.all(uniqueCouriers.map(async (company) => {
            csvCoverageMap[company] = await fetchCoverageByApi(company);
        }));

        // --- إعداد البيانات للإكسل ---
        const pinkColor = "#FFC0CB";
        const merchantNameSafe = typeof merchantName !== 'undefined' ? merchantName : "غير محدد";
        const totalColumns = visibleColumnKeys.length + 1; 

        let tableContent = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="UTF-8">
            <style>
                td, th { font-family: Arial, sans-serif; font-size: 12px; }
                .header-title { font-size: 18px; font-weight: bold; text-align: center; height: 40px; }
                .header-info { font-size: 14px; font-weight: bold; text-align: center; }
            </style>
        </head>
        <body>
        <table border="1" style="border-collapse: collapse;">
            <thead>
                <tr>
                    <td colspan="${totalColumns}" class="header-title" style="background-color: #f2f2f2;">طلبات العملاء</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info">اسم المتجر: ${merchantNameSafe}</td>
                </tr>
                
                <tr>
                    <td colspan="${totalColumns}" class="header-info" style="border-bottom: 2px solid #000;">تاريخ ووقت التقرير: ${displayDateTime}</td>
                </tr>

                <tr><td colspan="${totalColumns}"></td></tr>

                <tr>
                    <th style="background-color: ${pinkColor}; color: black; padding: 5px; font-weight: bold;">#</th>
                    ${headers.map(h => `<th style="background-color: ${pinkColor}; color: black; padding: 5px; font-weight: bold;">${h}</th>`).join('')}
                </tr>
            </thead>
            <tbody>`;

        ordersToProcess.forEach((order, index) => {
            tableContent += `<tr>`;
            tableContent += `<td style="background-color: ${pinkColor}; text-align: center; font-weight: bold;">${index + 1}</td>`;

            for (const key of visibleColumnKeys) {
                let value = "";
                if (key === "orderNumber") value = order._refId;
                else if (key === "status") value = order.status;
                else if (key === "delayDays") value = order._delayDays;
                else if (key === "orderDate") value = order._cleanDate;
                else if (key === "sinceLastUpdate") value = order._lastUpdateDate ? daysDiff(todayStr, order._lastUpdateDate) : "-";
                else if (key === "lastUpdate") value = order._lastUpdateDate;
                else if (key === "shippingCompany") value = order._cleanCourier;
                else if (key === "policyNumber") value = order.trackingNumber || "غير متاح";
                else if (key === "city") value = order.shippingCity || "";
                else if (key === "coverage") value = csvCoverageMap[order._cleanCourier] || "";
                else if (key === "country") value = order.shippingCountry || "";
                else if (key === "notes") value = order.note || "";
                else value = order[key] || "";

                tableContent += `<td style="text-align: center;">${value}</td>`;
            }
            tableContent += `</tr>`;
        });

        tableContent += `</tbody></table></body></html>`;

        const blob = new Blob([tableContent], { type: "application/vnd.ms-excel;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        // تحديث اسم الملف ليشمل الوقت أيضاً لتجنب تكرار الأسماء
        // نستبدل النقطتين : بـ شرطة - لأن النقطتين ممنوعة في أسماء الملفات
        const timeForFileName = timeString.replace(/:/g, "-").replace(" ", ""); 
        link.download = `Customer_Orders_${merchantNameSafe}_${todayStr}_${timeForFileName}.xls`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("Excel Error:", error);
        alert("حدث خطأ أثناء تحميل الملف.");
    } finally {
        if (generateBtn) generateBtn.innerHTML = originalBtnText;
    }
}

    // --- دوال مساعدة للواجهة ---
    function setupNoteEvents(referenceId, sallaOrderId) {
        const inputEl = document.getElementById(`note_${referenceId}`);
        const btnEl = document.getElementById(`btn_${referenceId}`);
        const detailsBtn = document.getElementById(`details_${referenceId}`);
        const deleteBtn = document.getElementById(`delete_${referenceId}`);

        if (btnEl) {
            btnEl.addEventListener("click", async () => {
                if (btnEl.innerText === "أضف" || btnEl.innerText === "تعديل") {
                    inputEl.removeAttribute("readonly");
                    inputEl.focus();
                    btnEl.innerText = "حفظ";
                } else if (btnEl.innerText === "حفظ") {
                    
                    const noteValue = inputEl.value;

                    if (!noteValue || noteValue.trim() === "") {
                alert("⚠️ لا يمكن حفظ ملاحظة فارغة! يرجى كتابة نص الملاحظة أولاً.");
                // إعادة التركيز على الحقل
                inputEl.focus(); 
                return; // ⛔ توقف هنا ولا ترسل للـ API
            }
                    const userEmailLocal = localStorage.getItem("user_email");
                    const adminEmail = localStorage.getItem("sala_admin_email");
                    
                    
                    const createdBy = adminEmail || userEmailLocal; 

                    const saved = await saveOrUpdateNote(sallaOrderId, noteValue, createdBy);
                   if (saved) {
                        inputEl.setAttribute("readonly", true);
                        btnEl.innerText = "تعديل";
                        alert("تم حفظ الملاحظة بنجاح ✅");
                    }
                }
            });
        }
        if (deleteBtn) {
            deleteBtn.addEventListener("click", async () => {


                if (!inputEl.value || inputEl.value.trim() === "") {
            alert("عفواً، لا توجد ملاحظة مسجلة لحذفها! ⚠️");
            return; // ⛔ توقف هنا ولا تكمل الكود
        }
                // التأكد من أن المستخدم يريد الحذف
                if (!confirm("هل أنت متأكد من رغبتك في حذف هذه الملاحظة نهائياً؟")) return;

                // تعطيل الزر مؤقتاً لتجنب التكرار
                deleteBtn.innerText = "...";
                deleteBtn.disabled = true;

                const isDeleted = await deleteNoteByApi(sallaOrderId);

                if (isDeleted) {
                    // 1. تفريغ حقل النص
                    if (inputEl) {
                        inputEl.value = "";
                        inputEl.setAttribute("readonly", true);
                    }
                    // 2. إعادة زر "تعديل" ليصبح "أضف"
                    if (btnEl) btnEl.innerText = "أضف";
                    
                    alert("تم حذف الملاحظة بنجاح ✅");
                }
                
                // إعادة تفعيل الزر
                deleteBtn.innerText = "X";
                deleteBtn.disabled = false;
            });
        }

        if (detailsBtn) {
            detailsBtn.addEventListener("click", async () => {
                const notesData = await fetchNotes(sallaOrderId); 
                const contentDiv = document.getElementById("noteDetailsContent");
                if (!notesData || !notesData.length) {
                    contentDiv.innerHTML = "<p>لا توجد تفاصيل إضافية مسجلة.</p>";
                } else {
                    const noteObj = notesData[0];
                    contentDiv.innerHTML = `
                    <p><strong>رقم الطلب:</strong> ${noteObj.orderNumber}</p>
                    <p><strong>الملاحظة:</strong> ${noteObj.note}</p>
                    <p><strong>بواسطة:</strong> ${noteObj.createdBy}</p>
                    <p><strong>التاريخ:</strong> ${noteObj.createdAt ?? "غير متاح"}</p>`;
                }
                document.getElementById("noteDetailsModal").classList.remove("hidden");
            });
        }
    }

    function setupHideShowEvents(tbody) {
        tbody.querySelectorAll(".show-order-checkbox").forEach((chk) => {
            chk.addEventListener("change", async (ev) => {
                const cb = ev.target;
                const orderNumber = cb.getAttribute("data-order");
                const row = cb.closest("tr");
                if (!cb.checked) {
                    row.style.opacity = "0.5";
                    row.style.backgroundColor = "#d538037e";
                    hiddenOrders.add(String(orderNumber));
                    await persistHide(orderNumber);
                } else {
                    row.style.opacity = "1";
                    row.style.backgroundColor = "";
                    hiddenOrders.delete(String(orderNumber));
                    await persistUnhide(orderNumber);
                }
            });
        });
    }

    function initPagination() {
        let rowsPerPage = parseInt(document.getElementById("rowsPerPage").value, 10);
        let currentPage = 1;
        const tbody = reportContainer.querySelector("#reportBody");

        function renderPage(page) {
            const rows = Array.from(tbody.querySelectorAll("tr"));
            const totalRows = rows.length;
            const totalPages = Math.ceil(totalRows / rowsPerPage);
            rows.forEach((r) => (r.style.display = "none"));
            const start = (page - 1) * rowsPerPage;
            const end = start + rowsPerPage;
            for (let i = start; i < end && i < totalRows; i++) {
                rows[i].style.display = "";
            }
            document.getElementById("pageInfo").innerText = `الصفحة ${page} من ${totalPages || 1}`;
            const fromRow = totalRows === 0 ? 0 : start + 1;
            const toRow = Math.min(end, totalRows);
            document.getElementById("rowsInfo").innerText = `عرض ${fromRow} إلى ${toRow} من إجمالي ${totalRows} طلب`;

            const prevBtn = document.getElementById("prevPage");
            const nextBtn = document.getElementById("nextPage");
            if (prevBtn) prevBtn.disabled = page === 1;
            if (nextBtn) nextBtn.disabled = page === totalPages || totalPages === 0;
        }

        const rowsPerPageEl = document.getElementById("rowsPerPage");
        rowsPerPageEl.onchange = (e) => {
            rowsPerPage = parseInt(e.target.value, 10);
            currentPage = 1;
            renderPage(currentPage);
        };

        document.getElementById("prevPage").onclick = () => { if (currentPage > 1) { currentPage--; renderPage(currentPage); } };
        document.getElementById("nextPage").onclick = () => {
            const totalPages = Math.ceil(tbody.querySelectorAll("tr").length / rowsPerPage);
            if (currentPage < totalPages) { currentPage++; renderPage(currentPage); }
        };
        renderPage(1);
    }

async function downloadPDF() {
        if (!isReportGenerated) { 
            alert("⚠️ الرجاء توليد التقرير أولاً."); 
            return; 
        }
        
        const reportWrapper = document.querySelector("#reportWrapper");
        if (!reportWrapper) return;

        // 1. إخفاء أزرار التنقل مؤقتاً
        const paginationControls = document.getElementById("paginationControls");
        if (paginationControls) paginationControls.style.display = "none";

        const today = toISODate(new Date());
        const tempInfoDiv = document.createElement("div");
        tempInfoDiv.id = "temp-pdf-header-info";
        tempInfoDiv.style.textAlign = "right";
        tempInfoDiv.style.marginBottom = "10px";
        tempInfoDiv.style.direction = "rtl";
        tempInfoDiv.innerHTML = `<h3 style="display:inline; margin-left: 20px;"> طلبات العملاء - ${merchantName}</h3><span style="font-weight: bold;">${today}</span>`;
        reportWrapper.prepend(tempInfoDiv);

        // مصفوفة لتخزين العناصر التي سيتم إخفاؤها لاستعادتها لاحقاً
        const hiddenCells = [];

        try {
            const tbody = reportContainer.querySelector("#reportBody");
            const allRows = Array.from(tbody.querySelectorAll("tr"));

            // 2. عرض الصفوف المفعلة فقط (تجاوز الصفحات واحترام الإخفاء)
            allRows.forEach(row => {
                const checkbox = row.querySelector(".show-order-checkbox");
                if (checkbox && checkbox.checked) {
                    row.style.display = ""; // إظهار
                } else {
                    row.style.display = "none"; // إخفاء
                }
            });

            // 3. إخفاء عمود "Checkboxes" (الأخير)
            reportWrapper.querySelectorAll("td:last-child, th:last-child").forEach(c => {
                hiddenCells.push({ el: c, display: c.style.display });
                c.style.display = "none";
            });

            // 4. 🔥 إخفاء عمود "الملاحظات" 🔥
            // نحدد رقم العمود بناءً على الهيدر
            const headers = Array.from(reportWrapper.querySelectorAll("thead th"));
            const notesIndex = headers.findIndex(th => th.innerText.includes("الملاحظات"));

            if (notesIndex !== -1) {
                // إخفاء الهيدر الخاص بالملاحظات
                hiddenCells.push({ el: headers[notesIndex], display: headers[notesIndex].style.display });
                headers[notesIndex].style.display = "none";

                // إخفاء خلايا الملاحظات في كل الصفوف
                allRows.forEach(row => {
                    const cells = row.children;
                    if (cells[notesIndex]) {
                        hiddenCells.push({ el: cells[notesIndex], display: cells[notesIndex].style.display });
                        cells[notesIndex].style.display = "none";
                    }
                });
            }

            // التقاط الصورة (بدون الملاحظات والعمود الأخير)
            const canvas = await html2canvas(reportWrapper, { scale: 2, useCORS: true });

            // استعادة العناصر المخفية فوراً
            hiddenCells.forEach(i => i.el.style.display = i.display);
            tempInfoDiv.remove();

            // إنشاء ملف PDF
            const imgData = canvas.toDataURL("image/png");
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: "l", unit: "pt", format: "a4" });
            const imgW = doc.internal.pageSize.getWidth() - 40;
            const imgH = canvas.height * (imgW / canvas.width);
            
            if (imgH <= doc.internal.pageSize.getHeight() - 40) {
                doc.addImage(imgData, "PNG", 20, 20, imgW, imgH);
            } else {
                let position = 0;
                const pageHeight = doc.internal.pageSize.getHeight() - 40;
                while (position < imgH) {
                    doc.addImage(imgData, 'PNG', 20, 20 - position, imgW, imgH);
                    position += pageHeight;
                    if (position < imgH) doc.addPage();
                }
            }

            doc.save(`Customer_Orders_${merchantName}_${today}.pdf`);

        } catch (err) {
            console.error("PDF Error:", err);
            alert("حدث خطأ أثناء إنشاء ملف PDF");
            // استعادة العناصر في حالة الخطأ أيضاً
            hiddenCells.forEach(i => i.el.style.display = i.display);
            if (tempInfoDiv) tempInfoDiv.remove();
        } finally {
            // إعادة تفعيل التصفح (Pagination)
            if (paginationControls) paginationControls.style.display = "";
            initPagination();
        }
    }

    // --- تهيئة الأحداث ---
    console.log("Setting up event listeners...");
    const generateBtn = reportContainer.querySelector("#delayed-generate-report-btn");
    const csvBtn = reportContainer.querySelector("#delayed-download-csv-btn");
    const pdfBtn = reportContainer.querySelector("#delayed-download-pdf-btn");

    if (generateBtn) generateBtn.addEventListener("click", generateDelayedReport);
    if (csvBtn) csvBtn.addEventListener("click", downloadCSV);
    if (pdfBtn) pdfBtn.addEventListener("click", downloadPDF);

    const endInp = reportContainer.querySelector("#delayed-endDate");
    const startInp = reportContainer.querySelector("#delayed-startDate");
    if (endInp && startInp) {
        const today = new Date();
        endInp.value = toISODate(today);
        const startOfYear = new Date(today.getFullYear(), 0, 1);
        startInp.value = toISODate(startOfYear);
    }

    (async () => {
        currentColumnOrder = getColumnOrder();
        await loadColumnVisibility();
        renderTableHeader();
    })();
    document.getElementById("closeNoteModal")?.addEventListener("click", () => {
        document.getElementById("noteDetailsModal").classList.add("hidden");
    });
}