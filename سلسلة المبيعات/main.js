function initSalesSeriesReport() {
    console.log("Starting initSalesSeriesReport (Updated API + Smart Country + Sales Sum)...");

    const reportContainer = document.getElementById('main-content');
    if (!reportContainer) return;

    // === إعداد التوكن والـ Chart متغيرات عامة ===
    const salaToken = localStorage.getItem("salla_access_token") || localStorage.getItem("salaToken") || localStorage.getItem("token");
    if (!salaToken) {
        reportContainer.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: التوكن غير موجود.</p>`;
        return;
    }
    const token = "Bearer " + salaToken;
    let timeChart;
    let merchantName = "";
    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email") || "";
    
    let isReportGenerated = false;

    // ✅ قاموس توحيد أسماء الدول
    const COUNTRY_MAPPING = {
        "sa": "السعودية", "ksa": "السعودية", "saudi": "السعودية", "saudi arabia": "السعودية", "المملكة العربية السعودية": "السعودية",
        "ae": "الامارات", "uae": "الامارات", "united arab emirates": "الامارات", "الإمارات": "الامارات",
        "kw": "الكويت", "kuwait": "الكويت",
        "qa": "قطر", "qatar": "قطر",
        "om": "عمان", "oman": "عمان",
        "bh": "البحرين", "bahrain": "البحرين",
        "eg": "مصر", "egypt": "مصر",
        "jo": "الاردن", "jordan": "الاردن", "الأردن": "الاردن"
    };

    // --- دوال مساعدة ---
    const toISODate = (d) => new Date(d).toISOString().split('T')[0];
    const formatMoney = (num) => new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(num || 0);

    // توحيد النصوص
    const norm = (s) => {
        if (!s) return "";
        return String(s).trim().toLowerCase()
            .replace(/[أإآ]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي');
    };

    // ✅ دالة تنسيق التاريخ للـ API (DD-MMM-YYYY)
    function formatDateForApi(dateStr) {
        if (!dateStr) return "";
        const [year, month, day] = dateStr.split("-");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthIndex = parseInt(month, 10) - 1;
        return `${day}-${months[monthIndex]}-${year}`;
    }

    // ✅ دالة للحصول على الاسم الموحد للدولة
    function normalizeCountryName(rawCountry) {
        if (!rawCountry) return "";
        const cleanName = norm(rawCountry);
        for (const [key, standardizedName] of Object.entries(COUNTRY_MAPPING)) {
            if (cleanName === norm(key) || cleanName.includes(norm(key))) {
                return standardizedName;
            }
        }
        return rawCountry;
    }

    // حساب مفتاح الفترة (يومي/أسبوعي/شهري)
    function getPeriodKey(orderDateISO, interval) {
        if (!orderDateISO) return "";
        const d = new Date(orderDateISO);
        if (isNaN(d.getTime())) return "";

        if (interval === "daily") {
            return d.toISOString().split('T')[0];
        }

        if (interval === "weekly") {
            const weekStart = new Date(d);
            weekStart.setDate(d.getDate() - d.getDay()); // بداية الأسبوع (الأحد)
            return weekStart.toISOString().split('T')[0];
        }

        // monthly
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }

    // --- جلب اسم البراند ---
    async function fetchMerchantInfo() {
        try {
            const infoUrl = `https://api.salla.dev/admin/v2/oauth2/user/info`;
            const res = await fetch(infoUrl, { headers: { Authorization: token, Accept: "application/json" } });
            if (res.status === 401) throw new Error("Unauthorized");
            const data = await res.json();
            return data?.data?.merchant?.name || data?.data?.name || "البراند_غير_معروف";
        } catch (e) {
            return "المتجر";
        }
    }

    // 🔥 دالة الجلب الجديدة (تستخدم API السيرفر مع Pagination Loop)
    async function fetchAllOrdersFromNewApi(email, startDate, endDate) {
        let allOrders = [];
        let pageNumber = 1;
        const pageSize = 200; 
        let totalPages = 1;

        if (!email) throw new Error("لم يتم العثور على البريد الإلكتروني.");

        const formattedStart = formatDateForApi(startDate);
        const formattedEnd = formatDateForApi(endDate);
        
        // لا نحتاج لفلتر شركة الشحن في هذا التقرير
        const courierParam = `&CourierName=`;

        try {
            do {
                const url = `https://sala.runasp.net/api/Orders/getStoreOrders?email=${encodeURIComponent(email)}&FromDate=${formattedStart}&ToDate=${formattedEnd}${courierParam}&PageNumber=${pageNumber}&PageSize=${pageSize}`;
                
                console.log(`Sales Series Report Fetching Page ${pageNumber}:`, url); 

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
                
                // تحديث حالة التحميل
                const tbody = reportContainer.querySelector("#reportBody");
                if(tbody) {
                     tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">جاري جلب الصفحة ${pageNumber} من ${totalPages}...</td></tr>`;
                }

                pageNumber++;

            } while (pageNumber <= totalPages);

            return allOrders;

        } catch (error) {
            console.error("Error fetching orders from new API:", error);
            throw error;
        }
    }

    // =========================================================
    // 🔥 دالة المعالجة الموحدة (Sales Series Logic)
    // =========================================================
    function processOrdersForSummary(allOrders, interval, selectedCountryRaw) {
        const summary = {};
        let totals = { executed: 0, delivering: 0, delivered: 0, cancelled: 0 };

        // توحيد اسم الدولة المختارة للفلترة
        const selectedCountry = selectedCountryRaw === 'all' ? 'all' : normalizeCountryName(selectedCountryRaw);

        allOrders.forEach(order => {
            // 1. استخراج التاريخ
            const rawDate = order.orderDate || (order.date && order.date.date) || order.date || order.created_at;
            const dateStr = rawDate ? (typeof rawDate === 'string' ? rawDate.split("T")[0].split(" ")[0] : "") : "";

            if (!dateStr) return;
            // ملاحظة: فلترة التاريخ تمت في السيرفر

            // 2. فلترة الدولة
            const rawCountry = order.shippingCountry || order.shippingCountryName || order.country || order.countryCode || 
                              (order.shipments && order.shipments[0] && order.shipments[0].ship_to && order.shipments[0].ship_to.country);
            
            const countryNorm = normalizeCountryName(rawCountry);

            if (selectedCountry !== 'all') {
                if (!countryNorm || !countryNorm.includes(selectedCountry)) return;
            }

            // 3. حساب الفترة
            const periodKey = getPeriodKey(dateStr, interval);
            if (!periodKey) return;

            // 4. استخراج المبلغ
            let amount = 0;
            if (typeof order.totalAmount !== 'undefined') {
                amount = parseFloat(order.totalAmount);
            } else if (order.total && order.total.amount) {
                amount = parseFloat(order.total.amount);
            }

            if (!summary[periodKey]) {
                summary[periodKey] = { executed: 0, delivering: 0, delivered: 0, cancelled: 0 };
            }

            // 5. تجميع المبالغ حسب الحالة
            const statusName = order.status || (order.status && order.status.name) || "";
            const s = norm(statusName);

            if (s.includes('تم التنفيذ') || s.includes('executed') || s.includes('completed')) {
                summary[periodKey].executed += amount;
                totals.executed += amount;
            } else if (s.includes('جاري التوصيل') || s.includes('delivering') || s.includes('shipping')) {
                summary[periodKey].delivering += amount;
                totals.delivering += amount;
            } else if (s.includes('تم التوصيل') || s.includes('delivered')) {
                summary[periodKey].delivered += amount;
                totals.delivered += amount;
            } else if (s.includes('ملغي') || s.includes('canceled') || s.includes('cancelled')) {
                summary[periodKey].cancelled += amount;
                totals.cancelled += amount;
            }
        });

        return { summary, totals };
    }

    // === الدالة الرئيسية لتوليد التقرير ===
    async function generateReport() {
        isReportGenerated = false;
        const tbody = reportContainer.querySelector("#reportBody");
        if (!tbody) return;
        tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">جاري الاتصال بالسيرفر...</td></tr>`;

        try {
            merchantName = await fetchMerchantInfo();
            const start = reportContainer.querySelector("#sales-series-startDate").value;
            const end = reportContainer.querySelector("#sales-series-endDate").value;
            const interval = reportContainer.querySelector("#sales-series-interval").value || "monthly";
            const countryRaw = reportContainer.querySelector("#sales-series-countryFilter").value || "all";
            
            if (!start || !end) {
                alert("الرجاء اختيار التواريخ");
                tbody.innerHTML = "";
                return;
            }

            // 🔥 جلب البيانات باستخدام API الجديد
            const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end);
            
            // معالجة البيانات
            const { summary, totals } = processOrdersForSummary(allOrders, interval, countryRaw);

            if (Object.keys(summary).length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5">لا توجد بيانات تطابق الفلاتر المحددة.</td></tr>`;
                const cb = reportContainer.querySelector("#chartBlock");
                if (cb) cb.style.display = 'none';
                return;
            }

            const totalSales = totals.executed + totals.delivering + totals.delivered;
            isReportGenerated = true;

            // رسم صف الإجماليات
            let html = `
                <tr class="bg-gray-100 dark:bg-gray-700 font-bold">
                    <td class="px-6 py-3">الإجمالي الكلي</td>
                    <td class="px-6 py-3">${formatMoney(totalSales)}</td>
                    <td class="px-6 py-3">${formatMoney(totals.executed)}</td>
                    <td class="px-6 py-3">${formatMoney(totals.delivering)}</td>
                    <td class="px-6 py-3">${formatMoney(totals.delivered)}</td>
                    <td class="px-6 py-3">${formatMoney(totals.cancelled)}</td>
                </tr>
            `;

            // رسم صفوف الفترات
            Object.keys(summary).sort().forEach(period => {
                const s = summary[period];
                const total = s.executed + s.delivering + s.delivered;
                html += `
                    <tr>
                        <td class="px-6 py-4">${period}</td>
                        <td class="px-6 py-4">${formatMoney(total)}</td>
                        <td class="px-6 py-4">${formatMoney(s.executed)}</td>
                        <td class="px-6 py-4">${formatMoney(s.delivering)}</td>
                        <td class="px-6 py-4">${formatMoney(s.delivered)}</td>
                        <td class="px-6 py-4">${formatMoney(s.cancelled)}</td>
                    </tr>
                `;
            });
            tbody.innerHTML = html;

            // عرض المخطط
            renderChart(summary);
            
            // تفعيل الترحيل
            initPagination();

        } catch (error) {
            console.error("Error generating report:", error);
            const errorMsg = error.message === "Unauthorized" ? "خطأ في المصادقة." : `حدث خطأ: ${error.message}`;
            tbody.innerHTML = `<tr><td colspan="6" class="text-center p-5 text-red-500">${errorMsg}</td></tr>`;
            const cb = reportContainer.querySelector("#chartBlock");
            if (cb) cb.style.display = 'none';
            isReportGenerated = false;
        }
    }

    // === Pagination setup ===
    function initPagination() {
        let rowsPerPage = parseInt(document.getElementById("rowsPerPage")?.value || 10, 10);
        let currentPage = 1;
        const tbody = reportContainer.querySelector("#reportBody");

        function renderPage(page) {
            const rows = Array.from(tbody.querySelectorAll("tr"));
            // استثناء صف الإجمالي (أول صف) من الترحيل
            const dataRows = rows.slice(1);
            const totalRows = dataRows.length;
            const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));

            dataRows.forEach(r => r.style.display = "none");
            
            const start = (page - 1) * rowsPerPage;
            const end = start + rowsPerPage;
            
            for (let i = start; i < end && i < totalRows; i++) {
                dataRows[i].style.display = "";
            }

            const pageInfo = document.getElementById("pageInfo");
            if(pageInfo) pageInfo.innerText = `الصفحة ${page} من ${totalPages}`;
            
            const rowsInfo = document.getElementById("rowsInfo");
            if(rowsInfo) {
                const fromRow = totalRows === 0 ? 0 : start + 1;
                const toRow = Math.min(end, totalRows);
                rowsInfo.innerText = `عرض ${fromRow} إلى ${toRow} من إجمالي ${totalRows}`;
            }

            const prevBtn = document.getElementById("prevPage");
            if(prevBtn) prevBtn.disabled = page === 1;
            
            const nextBtn = document.getElementById("nextPage");
            if(nextBtn) nextBtn.disabled = page === totalPages || totalRows === 0;
        }

        const rowsPerPageSelect = document.getElementById("rowsPerPage");
        if (rowsPerPageSelect) {
            rowsPerPageSelect.onchange = (e) => {
                rowsPerPage = parseInt(e.target.value, 10) || 10;
                currentPage = 1; renderPage(currentPage);
            };
        }

        const prevBtn = document.getElementById("prevPage");
        if(prevBtn) prevBtn.onclick = () => { if (currentPage > 1) { currentPage--; renderPage(currentPage); } };
        
        const nextBtn = document.getElementById("nextPage");
        if(nextBtn) nextBtn.onclick = () => { 
            const rows = Array.from(tbody.querySelectorAll("tr")).slice(1);
            const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
            if (currentPage < totalPages) { currentPage++; renderPage(currentPage); }
        };

        renderPage(1);
    }

    // --- رسم المخطط ---
    function renderChart(summary) {
        if (timeChart) {
            try { timeChart.destroy(); } catch (e) { /* ignore */ }
            timeChart = null;
        }
        const ctx = reportContainer.querySelector("#timeChart")?.getContext("2d");
        const chartBlock = reportContainer.querySelector("#chartBlock");
        if (!ctx || !chartBlock) return;
        chartBlock.style.display = 'block';

        const labels = Object.keys(summary).sort();
        const datasets = [
            { label: "تم التنفيذ", data: labels.map(k => summary[k].executed), backgroundColor: "#6C5CE7" },
            { label: "جاري التوصيل", data: labels.map(k => summary[k].delivering), backgroundColor: "#F9CA24" },
            { label: "تم التوصيل", data: labels.map(k => summary[k].delivered), backgroundColor: "#00B894" },
            { label: "ملغي", data: labels.map(k => summary[k].cancelled), backgroundColor: "#D63031" },
        ];
        timeChart = new Chart(ctx, {
            type: "bar",
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: "bottom" } },
                scales: { y: { beginAtZero: true } }
            }
        });
    }

    // --- تبديل ظهور المخطط ---
    function toggleCharts() {
        const chartBlock = reportContainer.querySelector("#chartBlock");
        if (chartBlock) chartBlock.style.display = (chartBlock.style.display === 'none') ? 'block' : 'none';
    }

    
async function downloadCSV() { // يفضل تغيير اسمها لاحقاً إلى downloadSalesSeriesExcel
    if (!isReportGenerated && !confirm("لم يتم توليد التقرير بعد. هل تريد تحميل البيانات مباشرة؟")) {
        return;
    }
    
    if (!userEmail) {
        alert("خطأ: لم يتم العثور على إيميل المستخدم لتحميل البيانات الكلية.");
        return;
    }

    // قراءة الفلاتر
    const start = reportContainer.querySelector("#sales-series-startDate").value;
    const end = reportContainer.querySelector("#sales-series-endDate").value;
    const interval = reportContainer.querySelector("#sales-series-interval").value;
    const countryRaw = reportContainer.querySelector("#sales-series-countryFilter").value;

    const btn = reportContainer.querySelector('#sales-series-download-csv-btn');
    const oldText = btn ? btn.innerText : "";
    if(btn) btn.innerText = "جاري التحضير...";

    try {
        // ✅ استخدام API الجديد للتحميل
        const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end);

        if (allOrders.length === 0) {
            alert("⚠️ لا توجد بيانات لتحميلها.");
            if(btn) btn.innerText = oldText;
            return;
        }

        // تطبيق الفلترة والتجميع
        const { summary, totals } = processOrdersForSummary(allOrders, interval, countryRaw);

        if (Object.keys(summary).length === 0) {
            alert("⚠️ لا توجد بيانات مطابقة للفلاتر المحددة.");
            if(btn) btn.innerText = oldText;
            return;
        }

        // --- دالة مساعدة لتنسيق العملات (فواصل + خانتين عشريتين) ---
        const fmt = (num) => {
            return Number(num || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2, 
                maximumFractionDigits: 2
            });
        };

        // --- 1. إعداد التوقيت والبيانات الأساسية ---
        const now = new Date();
        const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
        const timeString = now.toLocaleTimeString('en-US', { 
            timeZone: 'Asia/Riyadh',
            hour: '2-digit', 
            minute: '2-digit', 
            hour12: true 
        });
        const displayDateTime = `${todayStr} | ${timeString}`;
        const merchantNameSafe = typeof merchantName !== 'undefined' ? merchantName : "تقرير";

        // تعريف عناوين الأعمدة
        const headers = ["الفترة", "الإجمالي", "تم التنفيذ", "جاري التوصيل", "تم التوصيل", "ملغي"];
        
        // حساب الإجمالي الكلي للمبيعات (بدون الملغي)
        const totalSalesAmount = totals.executed + totals.delivering + totals.delivered;

        // الألوان والتنسيق
        const pinkColor = "#FFC0CB";
        const totalColumns = headers.length + 1; // +1 لعمود الترقيم

        // --- 2. بناء هيكل ملف الإكسل (HTML) ---
        let tableContent = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="UTF-8">
            <style>
                td, th { font-family: Arial, sans-serif; font-size: 12px; text-align: center; }
                .header-title { font-size: 18px; font-weight: bold; height: 40px; }
                .header-info { font-size: 14px; font-weight: bold; }
                .total-row { font-weight: bold; background-color: #e8e8e8; }
                
                /* تنسيق خاص للإكسل (عملة مع كسور) */
                .num-cell { mso-number-format:"\\#\\,\\#\\#0\\.00"; }
            </style>
        </head>
        <body>
        <table border="1" style="border-collapse: collapse;">
            <thead>
                <tr>
                    <td colspan="${totalColumns}" class="header-title" style="background-color: #f2f2f2;">تقرير سلسلة المبيعات (Sales Series)</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info">اسم المتجر: ${merchantNameSafe}</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info" style="border-bottom: 2px solid #000;">تاريخ ووقت التقرير: ${displayDateTime}</td>
                </tr>
                <tr><td colspan="${totalColumns}"></td></tr> <tr>
                    <th style="background-color: ${pinkColor}; color: black; padding: 5px;">#</th>
                    ${headers.map(h => `<th style="background-color: ${pinkColor}; color: black; padding: 5px;">${h}</th>`).join('')}
                </tr>
            </thead>
            <tbody>`;

        // --- 3. إضافة صف الإجمالي الكلي (في البداية) ---
        tableContent += `<tr class="total-row">
            <td style="background-color: ${pinkColor};">-</td>
            <td style="text-align: right; padding-right: 10px;">الإجمالي الكلي</td>
            <td class="num-cell">${fmt(totalSalesAmount)}</td>
            <td class="num-cell">${fmt(totals.executed)}</td>
            <td class="num-cell">${fmt(totals.delivering)}</td>
            <td class="num-cell">${fmt(totals.delivered)}</td>
            <td class="num-cell" style="color: red;">${fmt(totals.cancelled)}</td>
        </tr>`;

        // --- 4. إضافة صفوف الفترات الزمنية ---
        const sortedPeriods = Object.keys(summary).sort();
        
        sortedPeriods.forEach((period, index) => {
            const s = summary[period];
            const rowTotal = s.executed + s.delivering + s.delivered; // إجمالي الفترة
            
            tableContent += `<tr>
                <td style="background-color: ${pinkColor}; font-weight: bold;">${index + 1}</td>
                <td style="text-align: right; direction: ltr;">${period}</td> 
                <td class="num-cell">${fmt(rowTotal)}</td>
                <td class="num-cell">${fmt(s.executed)}</td>
                <td class="num-cell">${fmt(s.delivering)}</td>
                <td class="num-cell">${fmt(s.delivered)}</td>
                <td class="num-cell">${fmt(s.cancelled)}</td>
            </tr>`;
        });

        tableContent += `</tbody></table></body></html>`;

        // --- 5. إنشاء وتحميل الملف ---
        const blob = new Blob([tableContent], { type: "application/vnd.ms-excel;charset=utf-8" });
        const link = document.createElement("a");
        const timeForFileName = timeString.replace(/:/g, "-").replace(" ", ""); 
        
        link.href = URL.createObjectURL(blob);
        link.download = `Sales_Series_${merchantNameSafe}_${todayStr}_${timeForFileName}.xls`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("Error generating Excel:", error);
        alert("حدث خطأ أثناء توليد الملف: " + error.message);
    } finally {
        if(btn) btn.innerText = oldText || "📥 تحميل CSV";
    }
}
    // --- تحميل PDF ---
    async function downloadPDF() {
        if (!isReportGenerated) {
            alert("⚠️ الرجاء توليد التقرير أولاً.");
            return;
        }

        const reportWrapper = reportContainer.querySelector("#reportWrapper");
        const paginationControls = document.getElementById("paginationControls");
        if (paginationControls) paginationControls.style.display = "none";

        // إظهار الصفوف المخفية قبل الطباعة
        const tbody = reportContainer.querySelector("#reportBody");
        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.forEach(r => r.style.display = "");

        if (!reportWrapper) {
            alert("لم يتم العثور على عنصر التقرير.");
            if (paginationControls) paginationControls.style.display = "";
            renderPage(currentPage); // إعادة الباجينيشن
            return;
        }

        const today = toISODate(new Date());
        const tempInfoDiv = document.createElement('div');
        tempInfoDiv.id = 'temp-pdf-header-info';
        tempInfoDiv.style.textAlign = 'right';
        tempInfoDiv.style.marginBottom = '10px';
        tempInfoDiv.style.direction = 'rtl';
        tempInfoDiv.innerHTML = `<h3 style="display:inline; margin-left: 20px;">تقرير سلسلة المبيعات - ${merchantName}</h3>
                                 <span style="font-weight: bold; margin-right: 20px;">تاريخ التقرير: ${today}</span>`;
        reportWrapper.prepend(tempInfoDiv);

        const originalAnimation = Chart?.defaults?.animation;
        if (window.Chart && Chart.defaults) Chart.defaults.animation = false;
        try {
            const canvas = await html2canvas(reportWrapper, {
                scale: 2,
                useCORS: true,
                backgroundColor: document.body.classList.contains('dark-mode') ? '#1f2937' : '#ffffff'
            });
            if (window.Chart && Chart.defaults) Chart.defaults.animation = originalAnimation;

            const imgData = canvas.toDataURL("image/png");
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: "l", unit: "pt", format: "a4" });

            const pageW = doc.internal.pageSize.getWidth();
            const pageH = doc.internal.pageSize.getHeight();
            const margin = 20;
            const imgW = pageW - margin * 2;
            const ratio = imgW / canvas.width;
            const imgH = canvas.height * ratio;
            const pageContentH = pageH - margin * 2;
            if (imgH <= pageContentH) {
                doc.addImage(imgData, "PNG", margin, margin, imgW, imgH);
            } else {
                let position = 0;
                while (position < imgH) {
                    doc.addImage(imgData, 'PNG', margin, margin - position, imgW, imgH);
                    position += pageContentH;
                    if (position < imgH) doc.addPage();
                }
            }
            const fileName = `تقرير_سلسلة_المبيعات_${merchantName}_${today}.pdf`;
            doc.save(fileName);
        } catch (err) {
            console.error("PDF generation error:", err);
            alert("حدث خطأ أثناء إنشاء ملف PDF.");
        } finally {
            const tmp = document.getElementById('temp-pdf-header-info');
            if (tmp) tmp.remove();
            if (paginationControls) paginationControls.style.display = "";
            if (window.Chart && Chart.defaults) Chart.defaults.animation = originalAnimation;
            initPagination(); // إعادة الباجينيشن للصفحة الحالية
        }
    }

    // --- ربط الأزرار والـ init للقيم الافتراضية ---
    reportContainer.querySelector('#sales-series-generate-report-btn')?.addEventListener('click', generateReport);
    reportContainer.querySelector('#sales-series-toggle-charts-btn')?.addEventListener('click', toggleCharts);
    reportContainer.querySelector('#sales-series-download-csv-btn')?.addEventListener('click', downloadCSV);
    reportContainer.querySelector('#sales-series-download-pdf-btn')?.addEventListener('click', downloadPDF);

    const startInp = reportContainer.querySelector("#sales-series-startDate");
    const endInp = reportContainer.querySelector("#sales-series-endDate");
    if (startInp && endInp) {
        const today = new Date();
        endInp.value = toISODate(today);
        const lastYear = new Date();
        lastYear.setFullYear(today.getFullYear() - 1);
        startInp.value = toISODate(lastYear);
    }
}