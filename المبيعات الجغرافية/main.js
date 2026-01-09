function initGeographicalSalesReport() {
    console.log("Starting initGeographicalSalesReport (Updated API + Smart Country + Sales Sum)...");

    const reportContainer = document.getElementById('main-content');
    if (!reportContainer) {
        console.error("Error: Main content container not found.");
        return;
    }

    const salaToken = localStorage.getItem("salla_access_token");
    if (!salaToken) {
        reportContainer.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: توكن سلة غير موجود.</p>`;
        return;
    }
    const token = "Bearer " + salaToken;

    let chartOverall, chartDeliveredByCountry;
    let merchantName = ""; 
    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email") || "";
    
    // متغيرات لحفظ النتائج للـ Pagination
    let currentSummary = null;
    let currentTotals = null;
    let isReportGenerated = false;

    // القوائم المعتمدة
    const ALLOWED_STATUSES = ["جاري التوصيل", "تم التنفيذ", "تم التوصيل", "ملغي"];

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

    // --- الدوال المساعدة ---
    const toISODate = (d) => new Date(d).toISOString().split('T')[0];
    // ✅ دالة تنسيق العملة مع فاصلة الآلاف (للعرض في الجدول)
    const formatCurrency = (val) => {
        return Number(val || 0).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    };
    
    const norm = (s) => {
        if (!s) return "";
        return String(s).trim().toLowerCase()
            .replace(/[أإآ]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي');
    };

    const esc = (v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

    // ✅ دالة تنسيق التاريخ للـ API (DD-MMM-YYYY)
    function formatDateForApi(dateStr) {
        if (!dateStr) return "";
        const [year, month, day] = dateStr.split("-");
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthIndex = parseInt(month, 10) - 1;
        return `${day}-${months[monthIndex]}-${year}`;
    }

    // ✅ دالة للحصول على الاسم الموحد للدولة
    function getNormalizedCountry(rawCountry) {
        if (!rawCountry) return "غير معروف";
        const cleanName = norm(rawCountry);
        for (const [key, standardizedName] of Object.entries(COUNTRY_MAPPING)) {
            if (cleanName === norm(key) || cleanName.includes(norm(key))) {
                return standardizedName;
            }
        }
        return rawCountry;
    }

    async function fetchMerchantInfo() {
        try {
            const infoUrl = `https://api.salla.dev/admin/v2/oauth2/user/info`;
            const res = await fetch(infoUrl, { headers: { Authorization: token, Accept: "application/json" } });
            if (res.status === 401) throw new Error("Unauthorized");
            const data = await res.json();
            return data?.data?.merchant?.name || "البراند_غير_معروف";
        } catch (e) {
            return "المتجر";
        }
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
                
                console.log(`Sales Report Fetching Page ${pageNumber}:`, url); 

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
                     tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5">جاري جلب الصفحة ${pageNumber} من ${totalPages}...</td></tr>`;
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
    // 🔥 دالة المعالجة وتجميع المبيعات (Sales Logic)
    // =========================================================
    function processOrdersData(allOrders) {
        const summary = {};
        let totals = { executed: 0, delivering: 0, delivered: 0, cancelled: 0, total: 0 };
        const NORMALIZED_ALLOWED_STATUSES = ALLOWED_STATUSES.map(s => norm(s));

        allOrders.forEach((order) => {
            // 1. التحقق من الحالة
            const statusName = order.status || (order.status && order.status.name) || "";
            const s = norm(statusName);
            
            if (!NORMALIZED_ALLOWED_STATUSES.includes(s)) return;

            // 2. استخراج وتوحيد اسم الدولة
            const rawCountry = order.shippingCountry || (order.shipments && order.shipments[0]?.ship_to?.country) || "غير معروف";
            const country = getNormalizedCountry(rawCountry);

            // 3. استخراج المبلغ المالي
            let amount = 0;
            if (typeof order.totalAmount !== 'undefined') {
                amount = parseFloat(order.totalAmount);
            } else if (order.total && order.total.amount) {
                amount = parseFloat(order.total.amount);
            }

            // 4. تهيئة الكائن
            if (!summary[country]) {
                summary[country] = { executed: 0, delivering: 0, delivered: 0, cancelled: 0, total: 0 };
            }

            // 5. التجميع (جمع المبالغ المالية)
            if (s === norm("تم التنفيذ")) {
                summary[country].executed += amount;
                totals.executed += amount;
                summary[country].total += amount;
            } else if (s === norm("جاري التوصيل")) {
                summary[country].delivering += amount;
                totals.delivering += amount;
                summary[country].total += amount;
            } else if (s === norm("تم التوصيل")) {
                summary[country].delivered += amount;
                totals.delivered += amount;
                summary[country].total += amount;
            } else if (s === norm("ملغي")) {
                summary[country].cancelled += amount;
                totals.cancelled += amount;
            }
        });

        totals.total = totals.executed + totals.delivering + totals.delivered;
        return { summary, totals };
    }

    // --- 🔥 دالة توليد التقرير الرئيسية ---
    async function generateReport() {
        currentSummary = null;
        currentTotals = null;
        isReportGenerated = false;
        
        const tbody = reportContainer.querySelector("#reportBody");
        tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5">جاري الاتصال بالسيرفر...</td></tr>`;

        try {
            const start = reportContainer.querySelector("#sales-startDate").value;
            const end = reportContainer.querySelector("#sales-endDate").value;
            let selectedCompany = reportContainer.querySelector("#sales-shippingCompany").value.trim(); 
            if (selectedCompany === "") selectedCompany = "all";
            
            if (!start || !end) {
                alert("الرجاء اختيار التواريخ");
                tbody.innerHTML = "";
                return;
            }

            merchantName = await fetchMerchantInfo();

            // 🔥 استخدام API الجديد
            const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end, selectedCompany);

            // معالجة البيانات
            const { summary, totals } = processOrdersData(allOrders);

            if (Object.keys(summary).length === 0 && totals.total === 0) {
                tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5">لا توجد بيانات تطابق شروط البحث.</td></tr>`;
                reportContainer.querySelector("#chartsContainer").style.display = "none";
                return;
            }

            currentSummary = summary;
            currentTotals = totals;
            isReportGenerated = true;

            // رسم الجدول الإجمالي
            let tableHTML = `
            <tr class="bg-gray-100 dark:bg-gray-700 font-bold">
                <td class="p-4">0</td><td class="p-4">الإجمالي الكلي</td>
                <td class="p-4">${formatCurrency(totals.total)}</td>
                <td class="p-4">${formatCurrency(totals.executed)}</td>
                <td class="p-4">${formatCurrency(totals.delivering)}</td>
                <td class="p-4">${formatCurrency(totals.delivered)}</td>
                <td class="p-4">${formatCurrency(totals.cancelled)}</td>
            </tr>`;

            // رسم صفوف الدول
            let index = 1;
            Object.keys(summary).sort().forEach((country) => {
                const s = summary[country];
                tableHTML += `
                <tr>
                    <td class="p-4">${index++}</td><td class="p-4">${country}</td>
                    <td class="p-4">${formatCurrency(s.total)}</td>
                    <td class="p-4">${formatCurrency(s.executed)}</td>
                    <td class="p-4">${formatCurrency(s.delivering)}</td>
                    <td class="p-4">${formatCurrency(s.delivered)}</td>
                    <td class="p-4">${formatCurrency(s.cancelled)}</td>
                </tr>`;
            });

            tbody.innerHTML = tableHTML;
            reportContainer.querySelector("#chartsContainer").style.display = "grid";

            // رسم الرسوم البيانية
            renderCharts(summary, totals);
            
            // تفعيل الترحيل (Pagination)
            currentPage = 1;
            renderPage(currentPage);

        } catch (error) {
            console.error("Error generating report:", error);
            const errorMsg = error.message === "Unauthorized" ? "خطأ في المصادقة." : `حدث خطأ: ${error.message}`;
            tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5 text-red-500">${errorMsg}</td></tr>`;
            currentSummary = null;
            currentTotals = null;
        }
    }

    // --- Pagination Logic ---
    let rowsPerPage = parseInt(document.getElementById("rowsPerPage").value, 10);
    let currentPage = 1;

    function renderPage(page) {
        const tbody = reportContainer.querySelector("#reportBody");
        if (!tbody) return;
        const rows = Array.from(tbody.querySelectorAll("tr"));
        // استثناء صف الإجمالي (أول صف)
        const dataRows = rows.slice(1);
        const totalRows = dataRows.length;
        const totalPages = Math.ceil(totalRows / rowsPerPage);

        dataRows.forEach(r => (r.style.display = "none"));

        const start = (page - 1) * rowsPerPage;
        const end = start + rowsPerPage;

        for (let i = start; i < end && i < totalRows; i++) {
            dataRows[i].style.display = "";
        }

        const pageInfoEl = document.getElementById("pageInfo");
        if (pageInfoEl) pageInfoEl.innerText = `الصفحة ${page} من ${totalPages || 1}`;

        const rowsInfoEl = document.getElementById("rowsInfo");
        if (rowsInfoEl) {
            const fromRow = totalRows === 0 ? 0 : start + 1;
            const toRow = Math.min(end, totalRows);
            rowsInfoEl.innerText = `عرض ${fromRow} إلى ${toRow} من إجمالي ${totalRows}`;
        }

        const prevBtn = document.getElementById("prevPage");
        if (prevBtn) prevBtn.disabled = page === 1;

        const nextBtn = document.getElementById("nextPage");
        if (nextBtn) nextBtn.disabled = page === totalPages || totalPages === 0;
    }

    document.getElementById("rowsPerPage").onchange = (e) => {
        rowsPerPage = parseInt(e.target.value, 10);
        currentPage = 1;
        renderPage(currentPage);
    };
    document.getElementById("prevPage").onclick = () => {
        if (currentPage > 1) { currentPage--; renderPage(currentPage); }
    };
    document.getElementById("nextPage").onclick = () => {
        const tbody = reportContainer.querySelector("#reportBody");
        // نحسب الصفوف مع استثناء الأول
        const dataRowsCount = tbody.querySelectorAll("tr").length - 1;
        const totalPages = Math.ceil(dataRowsCount / rowsPerPage);
        if (currentPage < totalPages) { currentPage++; renderPage(currentPage); }
    };

    function renderCharts(summary, totals) {
        if (chartOverall) chartOverall.destroy();
        if (chartDeliveredByCountry) chartDeliveredByCountry.destroy();

        const ctxOverall = reportContainer.querySelector("#chartOverall")?.getContext("2d");
        if (ctxOverall) {
            chartOverall = new Chart(ctxOverall, {
                type: "pie",
                data: {
                    labels: ["تم التنفيذ", "تم التوصيل", "جاري التوصيل", "ملغي"],
                    datasets: [{ data: [totals.executed, totals.delivered, totals.delivering, totals.cancelled] }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });
        }

        const countries = Object.keys(summary).sort();
        const deliveredByCountry = countries.map((c) => summary[c].delivered);
        const ctxDelivered = reportContainer.querySelector("#chartDeliveredByCountry")?.getContext("2d");
        if (ctxDelivered) {
            chartDeliveredByCountry = new Chart(ctxDelivered, {
                type: "pie",
                data: { labels: countries, datasets: [{ data: deliveredByCountry }] },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });
        }
    }

    function toggleCharts() {
        const el = reportContainer.querySelector("#chartsContainer");
        if (el) el.style.display = el.style.display === "grid" ? "none" : "grid";
    }

async function downloadCSV() { // يفضل تغيير الاسم لاحقاً إلى downloadSalesGeoExcel
    if (!isReportGenerated && !confirm("لم يتم توليد التقرير بعد. هل تريد تحميل البيانات مباشرة؟")) {
        return;
    }

    if (!userEmail) {
        alert("خطأ: لم يتم العثور على إيميل المستخدم.");
        return;
    }

    // قراءة المدخلات
    const start = reportContainer.querySelector("#sales-startDate").value;
    const end = reportContainer.querySelector("#sales-endDate").value;
    let selectedCompany = reportContainer.querySelector("#sales-shippingCompany").value.trim();
    if (selectedCompany === "") selectedCompany = "all";

    const btn = reportContainer.querySelector('#sales-download-csv-btn');
    const oldText = btn ? btn.innerText : "";
    if(btn) btn.innerText = "جاري التحضير...";

    try {
        // ✅ جلب البيانات
        const allOrders = await fetchAllOrdersFromNewApi(userEmail, start, end, selectedCompany);

        if (allOrders.length === 0) {
            alert("⚠️ لا توجد بيانات لتحميلها.");
            if(btn) btn.innerText = oldText;
            return;
        }

        // معالجة البيانات
        const { summary, totals } = processOrdersData(allOrders);

        if (Object.keys(summary).length === 0 && totals.total === 0) {
            alert("⚠️ لا توجد بيانات مطابقة لشروط التقرير.");
            if(btn) btn.innerText = oldText;
            return;
        }
        
        // --- دالة مساعدة لتنسيق العملات (فواصل + خانتين عشريتين) ---
        const fmt = (num) => {
            // يضمن ظهور رقمين عشريين: 1,000.00
            return Number(num || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2, 
                maximumFractionDigits: 2
            });
        };

        // --- 1. إعداد التوقيت والبيانات الأساسية ---
        const now = new Date();
        const todayStr = now.toLocaleDateString('en-CA', { 
            timeZone: 'Asia/Riyadh' 
        });
        const timeString = now.toLocaleTimeString('en-US', { 
            timeZone: 'Asia/Riyadh',
            hour: '2-digit', 
            minute: '2-digit', 
            hour12: true 
        });
        const displayDateTime = `${todayStr} | ${timeString}`;
        const merchantNameSafe = typeof merchantName !== 'undefined' ? merchantName : "تقرير";

        // تعريف العناوين
        const headers = ["الدولة", "الإجمالي", "تم التنفيذ", "تم التوصيل", "جاري التوصيل", "ملغي"];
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
                    <td colspan="${totalColumns}" class="header-title" style="background-color: #f2f2f2;">تقرير المبيعات الجغرافية (Sales Geo Report)</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info">اسم المتجر: ${merchantNameSafe}</td>
                </tr>
                <tr>
                    <td colspan="${totalColumns}" class="header-info" style="border-bottom: 2px solid #000;">تاريخ ووقت التقرير: ${displayDateTime}</td>
                </tr>
                <tr><td colspan="${totalColumns}"></td></tr>

                <tr>
                    <th style="background-color: ${pinkColor}; color: black; padding: 5px;">#</th>
                    ${headers.map(h => `<th style="background-color: ${pinkColor}; color: black; padding: 5px;">${h}</th>`).join('')}
                </tr>
            </thead>
            <tbody>`;

        // --- 3. إضافة صف الإجمالي الكلي (الأموال) ---
        // تم استخدام fmt() و class="num-cell"
        tableContent += `<tr class="total-row">
            <td style="background-color: ${pinkColor};">-</td>
            <td style="text-align: right; padding-right: 10px;">الإجمالي الكلي</td>
            <td class="num-cell">${fmt(totals.total)}</td>
            <td class="num-cell">${fmt(totals.executed)}</td>
            <td class="num-cell">${fmt(totals.delivered)}</td>
            <td class="num-cell">${fmt(totals.delivering)}</td>
            <td class="num-cell" style="color: red;">${fmt(totals.cancelled)}</td>
        </tr>`;

        // --- 4. إضافة صفوف الدول ---
        const sortedCountries = Object.keys(summary).sort();
        let index = 1;

        sortedCountries.forEach((country) => {
            const s = summary[country];
            tableContent += `<tr>
                <td style="background-color: ${pinkColor}; font-weight: bold;">${index++}</td>
                <td style="text-align: right; padding-right: 10px;">${country}</td>
                <td class="num-cell">${fmt(s.total)}</td>
                <td class="num-cell">${fmt(s.executed)}</td>
                <td class="num-cell">${fmt(s.delivered)}</td>
                <td class="num-cell">${fmt(s.delivering)}</td>
                <td class="num-cell">${fmt(s.cancelled)}</td>
            </tr>`;
        });

        tableContent += `</tbody></table></body></html>`;

        // --- 5. إنشاء وتحميل الملف ---
        const blob = new Blob([tableContent], { type: "application/vnd.ms-excel;charset=utf-8" });
        const link = document.createElement("a");
        const timeForFileName = timeString.replace(/:/g, "-").replace(" ", "");
        
        link.href = URL.createObjectURL(blob);
        link.download = `Sales_Geo_Report_${merchantNameSafe}_${todayStr}_${timeForFileName}.xls`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
    } catch (error) {
        console.error("Error generating CSV:", error);
        alert("حدث خطأ أثناء توليد ملف CSV: " + error.message);
    } finally {
        if(btn) btn.innerText = oldText || "📥 تحميل CSV";
    }
}
    // --- PDF Download ---
    async function downloadPDF() {
        if (!isReportGenerated) { alert("⚠️ الرجاء توليد التقرير أولاً."); return; }
        const contentToCapture = reportContainer.querySelector("#pdf-export-area");
        if (!contentToCapture) return;
        
        const paginationControls = document.getElementById("paginationControls");
        if (paginationControls) paginationControls.style.display = "none";
        
        // إظهار الصفوف المخفية مؤقتاً
        const tbody = reportContainer.querySelector("#reportBody");
        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.forEach(r => r.style.display = "");

        const today = toISODate(new Date());
        const tempInfoDiv = document.createElement('div');
        tempInfoDiv.id = 'temp-pdf-header-info';
        tempInfoDiv.style.textAlign = 'right';
        tempInfoDiv.style.marginBottom = '10px';
        tempInfoDiv.style.direction = 'rtl';
        tempInfoDiv.innerHTML = `<h3 style="display:inline; margin-left: 20px;">تقرير المبيعات الجغرافية - ${merchantName}</h3><span style="font-weight: bold;">${today}</span>`;
        contentToCapture.prepend(tempInfoDiv);

        const originalAnimation = Chart.defaults.animation;
        Chart.defaults.animation = false;
        try {
            const canvas = await html2canvas(contentToCapture, { scale: 2, useCORS: true });
            Chart.defaults.animation = originalAnimation;
            const imgData = canvas.toDataURL("image/png");
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: "l", unit: "pt", format: "a4" });
            const imgW = doc.internal.pageSize.getWidth() - 40;
            const imgH = canvas.height * (imgW / canvas.width);
            
            if (imgH <= doc.internal.pageSize.getHeight() - 40) {
                doc.addImage(imgData, "PNG", 20, 20, imgW, imgH);
            } else {
                 let position = 0;
                 while (position < imgH) {
                     doc.addImage(imgData, 'PNG', 20, 20 - position, imgW, imgH);
                     position += doc.internal.pageSize.getHeight() - 40;
                     if (position < imgH) doc.addPage();
                 }
            }
            doc.save(`Geo_Sales_${merchantName}_${today}.pdf`);
        } catch (err) {
            console.error("PDF Error:", err);
            alert("حدث خطأ في PDF.");
        } finally {
            if (paginationControls) paginationControls.style.display = "";
            if(tempInfoDiv) tempInfoDiv.remove();
            renderPage(currentPage); // إعادة الباجينيشن
        }
    }

    // --- ربط الأحداث ---
    reportContainer.querySelector('#sales-generate-report-btn')?.addEventListener('click', generateReport);
    reportContainer.querySelector('#sales-download-csv-btn')?.addEventListener('click', downloadCSV);
    reportContainer.querySelector('#sales-download-pdf-btn')?.addEventListener('click', downloadPDF);
    reportContainer.querySelector('#sales-toggle-charts-btn')?.addEventListener('click', toggleCharts);

    const startInp = reportContainer.querySelector("#sales-startDate");
    const endInp = reportContainer.querySelector("#sales-endDate");
    if (startInp && endInp) {
        const today = new Date();
        endInp.value = toISODate(today);
        const lastYear = new Date();
        lastYear.setFullYear(today.getFullYear() - 1);
        startInp.value = toISODate(lastYear);
    }
}