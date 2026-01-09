window.initShippingReportPage = async function() {
    const container = document.getElementById('main-content') || document.body;

    const companySelect = container.querySelector("#companySelect");
    const saveBtn = container.querySelector("#saveBtn");
    const messageDiv = container.querySelector("#message");
    const recentTable = document.getElementById('recentReportsTable');
    
    // ============================================
    // 1. إعداد متغيرات وعناصر الـ Tags (Arrays)
    // ============================================
    let whatsappList = []; // سيتم ربطه بـ phoneNumbers
    let emailList = [];    // سيتم ربطه بـ emails

    const whatsappInput = container.querySelector("#whatsAppInput");
    const addWhatsappBtn = container.querySelector("#addWhatsappBtn");
    const whatsappTagsContainer = container.querySelector("#whatsappTagsContainer");

    const emailInput = container.querySelector("#emailInput");
    const addEmailBtn = container.querySelector("#addEmailBtn");
    const emailTagsContainer = container.querySelector("#emailTagsContainer");

    let currentReportId = null;
    let existingReportsMap = {}; 
    let currentUserId = null;

    // دالة رسم البطاقات (Tags)
    function renderTags(list, containerElement, removeCallback) {
        containerElement.innerHTML = '';
        list.forEach((item, index) => {
            const tag = document.createElement('span');
            tag.className = "inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800 shadow-sm";
            tag.innerHTML = `
                ${item}
                <button type="button" class="mr-2 text-blue-600 hover:text-red-600 dark:text-blue-300 dark:hover:text-red-400 font-bold focus:outline-none transition-colors">
                    &times;
                </button>
            `;
            // زر الحذف
            tag.querySelector('button').addEventListener('click', () => {
                removeCallback(index);
            });
            containerElement.appendChild(tag);
        });
    }

    // تحديث الواجهة
    function updateWhatsappUI() {
        renderTags(whatsappList, whatsappTagsContainer, (index) => {
            whatsappList.splice(index, 1);
            updateWhatsappUI();
        });
    }

    function updateEmailUI() {
        renderTags(emailList, emailTagsContainer, (index) => {
            emailList.splice(index, 1);
            updateEmailUI();
        });
    }

    // أزرار الإضافة
    addWhatsappBtn.addEventListener('click', () => {
        const val = whatsappInput.value.trim();
        if(val) {
            whatsappList.push(val);
            whatsappInput.value = '';
            updateWhatsappUI();
        }
    });

    addEmailBtn.addEventListener('click', () => {
        const val = emailInput.value.trim();
        if(val) {
            emailList.push(val);
            emailInput.value = '';
            updateEmailUI();
        }
    });

    // إضافة عبر زر Enter
    whatsappInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addWhatsappBtn.click(); }
    });
    emailInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addEmailBtn.click(); }
    });

    // ============================================
    // 2. الدوال المساعدة الأساسية
    // ============================================

    // تنسيق رسائل الخطأ
    function formatErrorMessage(data) {
        if (data?.errors && typeof data.errors === 'object') {
            return Object.values(data.errors).flat().join('<br>');
        }
        if (data?.detail) return data.detail;
        if (data?.title) return `حدث خطأ: ${data.title}`;
        return 'فشل في تحديث البيانات.';
    }

    // جلب معرف المستخدم
    async function fetchCurrentUserId() {
        if (currentUserId) return currentUserId;
        const adminEmail = localStorage.getItem('sala_admin_email');
        try {
            const idRes = await fetch('https://sala.runasp.net/api/Account/getUserId', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'accept': '*/*' },
                body: JSON.stringify({ email: adminEmail })
            });
            
            if (!idRes.ok) return null;
            const idData = await idRes.json();
            currentUserId = idData.userId;
            return currentUserId;
        } catch (err) {
            console.error("Error fetching UserID:", err);
            return null;
        }
    }

    // ============================================
    // 3. تحميل الشركات والبيانات
    // ============================================
   async function populateCompaniesDropdown() {
        try {
            await fetchCurrentUserId();
            if (!currentUserId) console.error("لم يتم العثور على UserID");

            // 1. جلب الشركات
            const companiesRes = await fetch('https://sala.runasp.net/api/ShippingCompanies/GetAllCompanies');
            if (!companiesRes.ok) throw new Error('فشل في جلب قائمة الشركات');
            
            let companiesList = await companiesRes.json();

            // 🔥🔥🔥 التعديل هنا: استبعاد الشركة رقم 4 🔥🔥🔥
            companiesList = companiesList.filter(c => c.id !== 4);

            // 2. جلب التقارير
            const reportsRes = await fetch('https://sala.runasp.net/api/CompanyReports/GetallCompanyReport');
            let reportsList = reportsRes.ok ? await reportsRes.json() : [];

            // فلترة التقارير الخاصة بالمستخدم الحالي
            const myReports = reportsList.filter(r => r.userId === currentUserId);

            existingReportsMap = {};
            myReports.forEach(r => {
                if(r.companyName) existingReportsMap[r.companyName.trim()] = r;
            });

            // 3. ملء القائمة
            companySelect.innerHTML = '<option value="">-- اختر شركة --</option>';
            companiesList.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.name; 
                const isConfigured = existingReportsMap[c.name.trim()];
                opt.textContent = (isConfigured ? '✅ ' : '➕ ') + c.name;
                companySelect.appendChild(opt);
            });

            await loadRecentCompanyReports(myReports);

        } catch (err) {
            console.error(err);
            companySelect.innerHTML = '<option value="">⚠️ خطأ في تحميل الشركات</option>';
        }
    }

    async function loadRecentCompanyReports(companiesList = null) {
        try {
            let companies = companiesList;
            if (!companies) {
                await fetchCurrentUserId();
                const response = await fetch('https://sala.runasp.net/api/CompanyReports/GetallCompanyReport');
                if (!response.ok) throw new Error('فشل في جلب بيانات الشركات');
                const allReports = await response.json();
                companies = allReports.filter(r => r.userId === currentUserId);
            }

            const thead = recentTable.parentElement.querySelector('thead tr');
            if(thead) {
                thead.innerHTML = `
                    <th class="py-3 px-4">#</th>
                    <th class="py-3 px-4">اسم الشركة</th>
                    <th class="py-3 px-4">التغطية</th>
                    <th class="py-3 px-4">تم التنفيذ</th>
                    <th class="py-3 px-4">جاري التوصيل</th>
                    <th class="py-3 px-4">مؤشر متوسط فترة التوصيل</th>
                    <th class="py-3 px-4">فترة البحث للطلبات المنتهية</th> 
                    <th class="py-3 px-4">تاريخ التقرير</th>
                `;
            }

            recentTable.innerHTML = "";
            if (!companies || companies.length === 0) {
                recentTable.innerHTML = `<tr><td colspan="8" class="py-4 text-gray-500 italic">⚠️ لا توجد بيانات شركات مضافة لهذا الحساب</td></tr>`;
                return;
            }

            companies.forEach((c, i) => {
                const row = `
                    <tr class="hover:bg-gray-50 dark:hover:bg-gray-700 transition">
                        <td class="py-3 px-4 font-semibold">${i + 1}</td>
                        <td class="py-3 px-4">${c.companyName || '-'}</td>
                        <td class="py-3 px-4">${c.coverageText || '-'}</td>
                        <td class="py-3 px-4 text-blue-600 font-medium">${c.isExecuted ?? 0}</td>
                        <td class="py-3 px-4 text-green-600 font-medium">${c.isDelivered ?? 0}</td>
                        <td class="py-3 px-4 text-purple-600 font-medium">${c.averageTime ?? 'N/A'}</td>
                        <td class="py-3 px-4 text-orange-600 font-medium">${c.expiredAverageTime ?? 0}</td> 
                        <td class="py-3 px-4">${c.lateReportSample ? new Date(c.lateReportSample).toLocaleDateString('en-CA') : '-'}</td>
                    </tr>`;
               recentTable.insertAdjacentHTML('beforeend', row);
            });
        } catch (err) {
            console.error(err);
            recentTable.innerHTML = `<tr><td colspan="8" class="py-4 text-red-600">❌ حدث خطأ أثناء تحميل التقارير</td></tr>`;
        }
    }

    // ============================================
    // 4. إدارة النموذج (تغيير، مسح، جلب تفاصيل)
    // ============================================

    function handleCompanyChange(companyName) {
        if (!companyName) {
            resetForm();
            currentReportId = null;
            return;
        }

        const existingReport = existingReportsMap[companyName.trim()];

        if (existingReport) {
            // وضع التعديل
            currentReportId = existingReport.id;
            fetchCompanyDetailsById(existingReport.id);
            if(messageDiv) {
                messageDiv.textContent = '✏️ وضع التعديل: لديك بيانات مسجلة لهذه الشركة.';
                messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-blue-100 text-blue-800';
                messageDiv.classList.remove('hidden');
                setTimeout(() => messageDiv.classList.add('hidden'), 3000);
            }
        } else {
            // وضع الإضافة
            currentReportId = null;
            resetForm();
            if(messageDiv) {
                messageDiv.textContent = '➕ وضع الإضافة: إدخال بيانات جديدة لحسابك.';
                messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-gray-100 text-gray-800';
                messageDiv.classList.remove('hidden');
                setTimeout(() => messageDiv.classList.add('hidden'), 3000);
            }
        }
    }

    function resetForm() {
        container.querySelector("#coverageText").value = '';
        container.querySelector("#isExecuted").value = 0;
        container.querySelector("#isDelivered").value = 0;
        container.querySelector("#monitoringPeriod").value = 0;
        
        // تصفير القوائم
        whatsappList = [];
        emailList = [];
        whatsappInput.value = '';
        emailInput.value = '';
        updateWhatsappUI();
        updateEmailUI();

        container.querySelector("#avgDeliveryIndicator").value = 0;
        container.querySelector("#expiredAverageTime").value = 0;
    }

    async function fetchCompanyDetailsById(reportId) {
        try {
            const res = await fetch(`https://sala.runasp.net/api/CompanyReports/GetCompanyReportById/${reportId}`);
            if (!res.ok) throw new Error('فشل جلب بيانات الشركة');
            const d = await res.json();
            
            if (currentUserId && d.userId !== currentUserId) {
                console.warn("بيانات لا تخص المستخدم الحالي");
                resetForm();
                currentReportId = null;
                return;
            }

            container.querySelector("#coverageText").value = d.coverageText || '';
            container.querySelector("#isExecuted").value = d.isExecuted || 0;
            container.querySelector("#isDelivered").value = d.isDelivered || 0;
            container.querySelector("#monitoringPeriod").value = d.monitoringPeriod || 0;
            container.querySelector("#avgDeliveryIndicator").value = d.averageTime || 0;
            container.querySelector("#expiredAverageTime").value = d.expiredAverageTime || 0;

            // 🔥 قراءة البيانات من الحقول الصحيحة (phoneNumbers & emails) 🔥
            
            // 1. Phone Numbers
            whatsappList = [];
            if (Array.isArray(d.phoneNumbers)) {
                whatsappList = d.phoneNumbers;
            } else if (typeof d.phoneNumbers === 'string' && d.phoneNumbers.trim() !== '') {
                // دعم البيانات القديمة (نص واحد)
                whatsappList = [d.phoneNumbers];
            }
            updateWhatsappUI();

            // 2. Emails
            emailList = [];
            if (Array.isArray(d.emails)) {
                emailList = d.emails;
            } else if (typeof d.emails === 'string' && d.emails.trim() !== '') {
                // دعم البيانات القديمة (نص واحد)
                emailList = [d.emails];
            }
            updateEmailUI();

        } catch (err) {
            console.error(err);
        }
    }

    // ============================================
    // 5. حفظ البيانات (محدث للمفاتيح الجديدة)
    // ============================================
   // ============================================
    // 5. حفظ البيانات (مع التحقق من الإدخال)
    // ============================================
    async function saveData() {
        const selectedCompanyName = companySelect.value;
        if (!selectedCompanyName) return alert('الرجاء اختيار شركة أولاً');

        const authToken = localStorage.getItem('salla_access_token') || localStorage.getItem('token');
        if (!authToken) return alert('⚠️ خطأ في المصادقة.');

        // 1. إضافة القيم الموجودة في خانات الكتابة (التي نسي المستخدم ضغط زر الإضافة لها)
        if(whatsappInput.value.trim()) { 
            whatsappList.push(whatsappInput.value.trim()); 
            whatsappInput.value = ''; 
            updateWhatsappUI(); 
        }
        if(emailInput.value.trim()) { 
            emailList.push(emailInput.value.trim()); 
            emailInput.value = ''; 
            updateEmailUI(); 
        }

        // ============================================================
        // 🔒 بداية التحقق (Validation) 
        // ============================================================
        
        // التحقق من وجود رقم واحد على الأقل
        if (whatsappList.length === 0) {
            messageDiv.innerHTML = '<i class="fas fa-exclamation-triangle"></i> يرجى إضافة <b>رقم هاتف/واتساب</b> واحد على الأقل قبل الحفظ.';
            messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-yellow-100 text-yellow-800 border border-yellow-200';
            messageDiv.classList.remove('hidden');
            // عمل تمرير (Scroll) للرسالة ليراها المستخدم
            messageDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return; // 🛑 إيقاف الدالة هنا
        }

        // التحقق من وجود إيميل واحد على الأقل
        if (emailList.length === 0) {
            messageDiv.innerHTML = '<i class="fas fa-exclamation-triangle"></i> يرجى إضافة <b>بريد إلكتروني</b> واحد على الأقل قبل الحفظ.';
            messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-yellow-100 text-yellow-800 border border-yellow-200';
            messageDiv.classList.remove('hidden');
            messageDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return; // 🛑 إيقاف الدالة هنا
        }
        // ============================================================


        saveBtn.disabled = true;
        saveBtn.querySelector('span').textContent = 'جاري الحفظ...';
        messageDiv.classList.add('hidden');

        try {
            const userId = await fetchCurrentUserId();
            if (!userId) throw new Error('فشل في التعرف على المستخدم');

            let today = new Date();
            const formattedDate = today.toISOString().split('T')[0];

            const payload = {
                companyName: selectedCompanyName,
                coverageText: container.querySelector("#coverageText").value,
                isExecuted: parseInt(container.querySelector("#isExecuted").value) || 0,
                isDelivered: parseInt(container.querySelector("#isDelivered").value) || 0,
                monitoringPeriod: parseInt(container.querySelector("#monitoringPeriod").value) || 0,
                
                // إرسال المصفوفات
                phoneNumbers: whatsappList, 
                emails: emailList,

                averageTime: parseInt(container.querySelector("#avgDeliveryIndicator").value) || 0,
                expiredAverageTime: parseInt(container.querySelector("#expiredAverageTime").value) || 0,
                lateReportSample: formattedDate,
                userId: userId
            };

            let response;
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${authToken}`
            };

            if (currentReportId) {
                payload.id = currentReportId; 
                response = await fetch(`https://sala.runasp.net/api/CompanyReports/UpdateCompanyReportBy/${currentReportId}`, {
                    method: 'PUT', headers, body: JSON.stringify(payload)
                });
            } else {
                response = await fetch(`https://sala.runasp.net/api/CompanyReports/AddCompanyReport`, {
                    method: 'POST', headers, body: JSON.stringify(payload)
                });
            }

            if (response.ok) {
                const actionType = currentReportId ? 'تحديث' : 'إضافة';
                messageDiv.textContent = `✅ تم ${actionType} البيانات بنجاح!`;
                messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300';
                await populateCompaniesDropdown();
            } else {
                let result;
                try { result = await response.json(); } catch(e) { result = null; }
                messageDiv.innerHTML = formatErrorMessage(result);
                messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300';
            }
        } catch (err) {
            console.error(err);
            messageDiv.textContent = `❌ ${err.message}`;
            messageDiv.className = 'mt-4 p-3 rounded-lg text-center text-sm bg-red-100 text-red-800';
        } finally {
            messageDiv.classList.remove('hidden');
            // إخفاء الرسالة بعد 5 ثواني
            setTimeout(() => {
                if(messageDiv.textContent.includes('نجاح')) {
                    messageDiv.classList.add('hidden');
                }
            }, 5000);
            
            saveBtn.disabled = false;
            saveBtn.querySelector('span').textContent = 'حفظ القيم';
        }
    }

    // --- تهيئة الأحداث ---
    if(companySelect) {
        companySelect.addEventListener('change', e => handleCompanyChange(e.target.value));
    }
    if(saveBtn) {
        saveBtn.addEventListener('click', saveData);
    }

    // التشغيل المبدئي
    populateCompaniesDropdown();
}

// تشغيل الدالة عند جاهزية الصفحة
if (typeof window.initShippingReportPage === 'function') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', window.initShippingReportPage);
    } else {
        window.initShippingReportPage();
    }
}