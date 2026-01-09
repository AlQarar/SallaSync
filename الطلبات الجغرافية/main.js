function initGeographicalOrdersReport() {
    console.log("Starting initGeographicalOrdersReport (Updated API + Smart Country Merge)...");

    const reportContainer = document.getElementById('main-content');
    if (!reportContainer) return;

    var salaToken = localStorage.getItem("salla_access_token");
    if (!salaToken) {
        reportContainer.innerHTML = `<p class="text-center text-red-500 p-10">خطأ: لم يتم العثور على توكن سلة.
        يرجى تسجيل الدخول مرة أخرى.</p>`;
        return;
    }
    const token = "Bearer " + salaToken;
    let merchantName = "";
    let chartOverall, chartDeliveredByCountry;
    
    // متغيرات لحفظ البيانات للترحيل (Pagination داخل الجدول)
    let currentSummary = null;
    let currentTotals = null;
    let isReportGenerated = false;

    const userEmail = localStorage.getItem("user_email") || localStorage.getItem("sala_admin_email") || "";
    const ALLOWED_STATUSES = ["جاري التوصيل", "تم التنفيذ", "تم التوصيل", "ملغي"];

    // ✅ قاموس لتوحيد أسماء الدول (لدمج الإحصائيات)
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
    function getNormalizedCountry(rawCountry) {
        if (!rawCountry) return "غير معروف";
        const cleanName = norm(rawCountry);
        // البحث في القاموس
        for (const [key, standardizedName] of Object.entries(COUNTRY_MAPPING)) {
            if (cleanName === norm(key) || cleanName.includes(norm(key))) {
                return standardizedName;
            }
        }
        return rawCountry; // إذا لم يوجد في القاموس، نعيد الاسم كما هو
    }

    const esc = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;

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
        // Encode URI Component مهم جداً للأسماء العربية والرموز
        const courierParam = `&CourierName=${encodeURIComponent(courierValue)}`;

        try {
            do {
                const url = `https://sala.runasp.net/api/Orders/getStoreOrders?email=${encodeURIComponent(email)}&FromDate=${formattedStart}&ToDate=${formattedEnd}${courierParam}&PageNumber=${pageNumber}&PageSize=${pageSize}`;
                
                console.log(`Geo Report Fetching Page ${pageNumber}:`, url); // Debugging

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
                
                // تحديث حالة التحميل في الجدول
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
    // 🔥 دالة المعالجة وتجميع البيانات (Logic)
    // =========================================================
    function processOrdersData(allOrders) {
        const summary = {};
        let totals = { executed: 0, delivering: 0, delivered: 0, cancelled: 0, total: 0 };
        const NORMALIZED_ALLOWED_STATUSES = ALLOWED_STATUSES.map(s => norm(s));

        allOrders.forEach((order) => {
            // ملاحظة: الـ API قام بفلترة التاريخ والشركة مسبقاً، لذا نركز هنا على الحالة والدولة

            // 1. التحقق من الحالة
            const statusName = order.status || (order.status && order.status.name) || "";
            const s = norm(statusName);
            
            if (!NORMALIZED_ALLOWED_STATUSES.includes(s)) return;

            // 2. استخراج وتوحيد اسم الدولة
            const rawCountry = order.shippingCountry || (order.shipments && order.shipments[0] && order.shipments[0].ship_to && order.shipments[0].ship_to.country) || "غير معروف";
            const country = getNormalizedCountry(rawCountry);

            if (!summary[country]) {
                summary[country] = { executed: 0, delivering: 0, delivered: 0, cancelled: 0, total: 0 };
            }

            // 3. التجميع (حساب العدد)
            if (s === norm("تم التنفيذ")) {
                summary[country].executed++;
                totals.executed++;
                summary[country].total++; // يعتبر طلب ناجح
            } else if (s === norm("جاري التوصيل")) {
                summary[country].delivering++;
                totals.delivering++;
                summary[country].total++; // يعتبر طلب ناجح (تحت الإجراء)
            } else if (s === norm("تم التوصيل")) {
                summary[country].delivered++;
                totals.delivered++;
                summary[country].total++; // يعتبر طلب ناجح
            } else if (s === norm("ملغي")) {
                summary[country].cancelled++;
                totals.cancelled++;
                // لا نضيف الملغي للإجمالي العام للطلبات الناجحة، أو حسب الرغبة. 
                // في الكود السابق كان الملغي لا يضاف لـ totals.total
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
        if (!tbody) return;
        tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5">جاري الاتصال بالسيرفر وجلب البيانات...</td></tr>`;

        try {
            const start = reportContainer.querySelector("#startDate").value;
            const end = reportContainer.querySelector("#endDate").value;
            let carrierElement = reportContainer.querySelector("#carrier");
            let selectedCompany = carrierElement ? carrierElement.value.trim() : "all";
            if (selectedCompany === "") selectedCompany = "all";

            if (!start || !end) {
                alert("الرجاء تحديد تاريخ البداية والنهاية");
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

            // رسم الجدول (الصف الأول للإجماليات)
            let tableHTML = `
                <tr class="bg-gray-100 dark:bg-gray-700 font-bold">
                    <td class="px-6 py-3">0</td>
                    <td class="px-6 py-3">الإجمالي الكلي</td>
                    <td class="px-6 py-3">${totals.total}</td>
                    <td class="px-6 py-3">${totals.executed}</td>
                    <td class="px-6 py-3">${totals.delivered}</td>
                    <td class="px-6 py-3">${totals.delivering}</td>
                    <td class="px-6 py-3">${totals.cancelled}</td>
                </tr>`;

            let index = 1;
            Object.keys(summary).sort().forEach((country) => {
                const s = summary[country];
                tableHTML += `
                <tr>
                    <td class="px-6 py-4">${index++}</td>
                    <td class="px-6 py-4">${country}</td>
                    <td class="px-6 py-4">${s.total}</td>
                    <td class="px-6 py-4">${s.executed}</td>
                    <td class="px-6 py-4">${s.delivered}</td>
                    <td class="px-6 py-4">${s.delivering}</td>
                    <td class="px-6 py-4">${s.cancelled}</td>
                </tr>`;
            });
            
            // نخزن الـ HTML الكامل ولكن لا نعرضه كله فوراً بسبب الـ Pagination
            // هنا سنقوم بحيلة بسيطة: نخزن الصفوف في الذاكرة ونستدعي renderPage
            tbody.innerHTML = tableHTML;
            
            reportContainer.querySelector("#chartsContainer").style.display = "grid";
            renderCharts(summary, totals);
            
            // تفعيل الترحيل
            currentPage = 1;
            renderPage(currentPage);

        } catch (error) {
            currentSummary = null;
            currentTotals = null;
            isReportGenerated = false;
            console.error("Error generating report:", error);
            tbody.innerHTML = `<tr><td colspan="7" class="text-center p-5 text-red-500">حدث خطأ: ${error.message}</td></tr>`;
        }
    }

    // --- Pagination Logic ---
    let rowsPerPage = parseInt(document.getElementById("rowsPerPage").value, 10);
    let currentPage = 1;

    function renderPage(page) {
        const tbody = reportContainer.querySelector("#reportBody");
        if (!tbody) return;

        const rows = Array.from(tbody.querySelectorAll("tr"));
        // استثناء صف الإجمالي (أول صف) من الإخفاء إذا أردنا بقاءه ظاهراً دائماً، 
        // أو معاملته كجزء من البيانات. هنا سنعامله كجزء من البيانات.
        
        const totalRows = rows.length;
        const totalPages = Math.ceil(totalRows / rowsPerPage);

        rows.forEach(r => (r.style.display = "none"));
        
        const startIdx = (page - 1) * rowsPerPage;
        const endIdx = startIdx + rowsPerPage;

        for (let i = startIdx; i < endIdx && i < totalRows; i++) {
            rows[i].style.display = "";
        }

        const pageInfoEl = document.getElementById("pageInfo");
        if (pageInfoEl) pageInfoEl.innerText = `الصفحة ${page} من ${totalPages || 1}`;

        const rowsInfoEl = document.getElementById("rowsInfo");
        if (rowsInfoEl) {
            const fromRow = totalRows === 0 ? 0 : startIdx + 1;
            const toRow = Math.min(endIdx, totalRows);
            rowsInfoEl.innerText = `عرض الدول من ${fromRow} إلى ${toRow} من إجمالي ${totalRows}`;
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
        if (currentPage > 1) {
            currentPage--;
            renderPage(currentPage);
        }
    };
    document.getElementById("nextPage").onclick = () => {
        const tbody = reportContainer.querySelector("#reportBody");
        const totalPages = Math.ceil(tbody.querySelectorAll("tr").length / rowsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            renderPage(currentPage);
        }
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

    async function downloadCSV() { // يفضل تغيير الاسم لاحقاً إلى downloadGeoReportExcel
    if (!isReportGenerated && !confirm("لم يتم توليد التقرير بعد. هل تريد تحميل البيانات مباشرة؟")) {
        return;
    }

    if (!userEmail) {
        alert("خطأ: لم يتم العثور على إيميل المستخدم.");
        return;
    }

    // قراءة المدخلات
    const start = reportContainer.querySelector("#startDate").value;
    const end = reportContainer.querySelector("#endDate").value;
    let carrierElement = reportContainer.querySelector("#carrier");
    let selectedCompany = carrierElement ? carrierElement.value.trim() : "all";
    if (selectedCompany === "") selectedCompany = "all";

    const btn = reportContainer.querySelector('#geo-download-csv-btn');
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

        // --- دالة مساعدة لتنسيق الأرقام (1,000 Separator) ---
        const fmt = (num) => {
            return (num || 0).toLocaleString('en-US');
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

        // تعريف العناوين
        const headers = ["الدولة", "الإجمالي", "تم التنفيذ", "تم التوصيل", "جاري التوصيل", "ملغي"];
        const pinkColor = "#FFC0CB";
        const totalColumns = headers.length + 1; // +1 لعمود الترقيم (#)

        // --- 2. بناء هيكل ملف الإكسل (HTML) ---
        // تمت إضافة .num-cell في الـ style لتنسيق الأرقام داخل إكسل
        let tableContent = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="UTF-8">
            <style>
                td, th { font-family: Arial, sans-serif; font-size: 12px; text-align: center; }
                .header-title { font-size: 18px; font-weight: bold; height: 40px; }
                .header-info { font-size: 14px; font-weight: bold; }
                .total-row { font-weight: bold; background-color: #e8e8e8; }
                /* تنسيق خاص للإكسل ليظهر فواصل الآلاف */
                .num-cell { mso-number-format:"\\#\\,\\#\\#0"; }
            </style>
        </head>
        <body>
        <table border="1" style="border-collapse: collapse;">
            <thead>
                <tr>
                    <td colspan="${totalColumns}" class="header-title" style="background-color: #f2f2f2;">تقرير الطلبات الجغرافية (Geographical Report)</td>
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

        // --- 3. إضافة صف الإجمالي الكلي (في البداية) ---
        // تم استخدام class="num-cell" ودالة fmt()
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
        
        sortedCountries.forEach((country, index) => {
            const s = summary[country];
            tableContent += `<tr>
                <td style="background-color: ${pinkColor}; font-weight: bold;">${index + 1}</td>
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
        link.download = `Geo_Report_${merchantNameSafe}_${todayStr}_${timeForFileName}.xls`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("CSV/Excel Error:", error);
        alert("حدث خطأ أثناء توليد الملف: " + error.message);
    } finally {
        if(btn) btn.innerText = oldText || "📥 تحميل CSV";
    }
}
    async function downloadPDF() {
        if (!isReportGenerated) {
            alert("⚠️ الرجاء توليد التقرير أولاً.");
            return;
        }
        
        const contentToCapture = reportContainer.querySelector("#pdf-export-area");
        const paginationControls = document.getElementById("paginationControls");
        if (paginationControls) paginationControls.style.display = "none";

        // إظهار كافة الصفوف المخفية بسبب الـ Pagination لطباعتها
        const tbody = reportContainer.querySelector("#reportBody");
        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.forEach(r => r.style.display = "");

        if (!contentToCapture) {
            alert("لم يتم العثور على عنصر التقرير.");
            if (paginationControls) paginationControls.style.display = "";
            renderPage(currentPage); // إعادة الـ Pagination
            return;
        }

        const today = toISODate(new Date());
        const tempInfoDiv = document.createElement('div');
        tempInfoDiv.id = 'temp-pdf-header-info';
        tempInfoDiv.style.textAlign = 'right';
        tempInfoDiv.style.marginBottom = '10px';
        tempInfoDiv.style.direction = 'rtl';
        const titleText = `تقرير الطلبات الجغرافية - ${merchantName}`;
        const dateText = `تاريخ التقرير: ${today}`;
        tempInfoDiv.innerHTML =
            `<h3 style="display:inline; margin-left: 20px;">${titleText}</h3>
             <span style="font-weight: bold; margin-right: 20px;">${dateText}</span>`;
        contentToCapture.prepend(tempInfoDiv);

        const originalAnimation = Chart.defaults.animation;
        Chart.defaults.animation = false;
        try {
            const canvas = await html2canvas(contentToCapture, {
                scale: 2,
                useCORS: true,
                backgroundColor: document.body.classList.contains('dark-mode') ? '#1f2937' : '#ffffff'
            });
            Chart.defaults.animation = originalAnimation;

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
                    if (position < imgH) {
                        doc.addPage();
                    }
                }
            }

            const fileName = `تقرير_الطلبات_الجغرافية_${merchantName}_${today}.pdf`;
            doc.save(fileName);

        } catch (err) {
            Chart.defaults.animation = originalAnimation;
            console.error("PDF Error:", err);
            alert("حدث خطأ أثناء إنشاء ملف PDF.");
        } finally {
            if (paginationControls) paginationControls.style.display = "";
            if (tempInfoDiv) tempInfoDiv.remove();
            renderPage(currentPage); // إعادة إخفاء الصفوف الزائدة
        }
    }

    function toggleCharts() {
        const el = reportContainer.querySelector("#chartsContainer");
        if (el) el.style.display = el.style.display === "grid" ? "none" : "grid";
    }

    reportContainer.querySelector('#geo-generate-report-btn')?.addEventListener('click', generateReport);
    reportContainer.querySelector('#geo-download-csv-btn')?.addEventListener('click', downloadCSV);
    reportContainer.querySelector('#geo-download-pdf-btn')?.addEventListener('click', downloadPDF);
    reportContainer.querySelector('#geo-toggle-charts-btn')?.addEventListener('click', toggleCharts);

    const startInp = reportContainer.querySelector("#startDate");
    const endInp = reportContainer.querySelector("#endDate");
    if (startInp && endInp) {
        const today = new Date();
        endInp.value = toISODate(today);
        const lastYear = new Date(today);
        lastYear.setFullYear(today.getFullYear() - 1);
        startInp.value = toISODate(lastYear);
    }
}