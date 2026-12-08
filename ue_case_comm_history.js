/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 *
 * Case Communication History
 * Adds a "Communication History" subtab on the Case (view/edit) that lists every
 * Case Communication record (customrecord_case_communication) for the case:
 * full rich-text message (no truncation), header details and attachments.
 */
define(['N/search', 'N/ui/serverWidget', 'N/runtime', 'N/url', 'N/record'], (search, serverWidget, runtime, url, record) => {

    const REC_TYPE = 'customrecord_case_communication';

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    // Keep the email's formatting but stop page-level tags/styles/scripts from leaking into the Case page
    const cleanHtml = (html) => {
        let h = String(html || '');
        if (!/<[a-z][\s\S]*>/i.test(h)) {
            return esc(h).replace(/\r?\n/g, '<br>');
        }
        h = h.replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi, '')
             .replace(/<\/?(html|body|meta|link|base)[^>]*>/gi, '')
             .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        return h;
    };

    const beforeLoad = (context) => {
        try {
            if (runtime.executionContext !== runtime.ContextType.USER_INTERFACE) return;
            if (context.type !== context.UserEventType.VIEW && context.type !== context.UserEventType.EDIT) return;

            const caseId = context.newRecord.id;
            if (!caseId) return;

            const form = context.form;
            form.addTab({ id: 'custpage_commhist_tab', label: 'Communication History' });
            const fld = form.addField({
                id: 'custpage_commhist_html',
                type: serverWidget.FieldType.INLINEHTML,
                label: 'Communication History',
                container: 'custpage_commhist_tab'
            });

            const comms = {};
            const order = [];

            const s = search.create({
                type: REC_TYPE,
                filters: [
                    ['custrecord_case', 'anyof', caseId], 'AND',
                    ['isinactive', 'is', 'F']
                ],
                columns: [
                    search.createColumn({ name: 'custrecord_communication_date', sort: search.Sort.DESC }),
                    search.createColumn({ name: 'custrecord_communication_time', sort: search.Sort.DESC }),
                    search.createColumn({ name: 'internalid', sort: search.Sort.DESC }),
                    'custrecord_from', 'custrecord_from_name', 'custrecord_from_email_address',
                    'custrecord_to_email', 'custrecord_cc', 'custrecord_bcc', 'custrecord_subject',
                    'custrecord_message', 'custrecord_emailed', 'custrecord_phone_call', 'custrecord_internal_only',
                    search.createColumn({ name: 'internalid', join: 'file' }),
                    search.createColumn({ name: 'name', join: 'file' }),
                    search.createColumn({ name: 'url', join: 'file' })
                ]
            });

            const paged = s.runPaged({ pageSize: 1000 });
            paged.pageRanges.forEach((range) => {
                paged.fetch({ index: range.index }).data.forEach((r) => {
                    const id = r.id;
                    if (!comms[id]) {
                        comms[id] = {
                            id,
                            date: r.getValue('custrecord_communication_date'),
                            time: r.getText('custrecord_communication_time') || r.getValue('custrecord_communication_time'),
                            from: r.getValue('custrecord_from_name') || r.getText('custrecord_from'),
                            fromEmail: r.getValue('custrecord_from_email_address'),
                            to: r.getText('custrecord_to_email'),
                            cc: r.getValue('custrecord_cc'),
                            bcc: r.getValue('custrecord_bcc'),
                            subject: r.getValue('custrecord_subject'),
                            message: r.getValue('custrecord_message'),
                            emailed: r.getValue('custrecord_emailed'),
                            phone: r.getValue('custrecord_phone_call'),
                            internal: r.getValue('custrecord_internal_only'),
                            files: []
                        };
                        order.push(id);
                    }
                    const fileId = r.getValue({ name: 'internalid', join: 'file' });
                    if (fileId && !comms[id].files.some((f) => f.id === fileId)) {
                        comms[id].files.push({
                            id: fileId,
                            name: r.getValue({ name: 'name', join: 'file' }),
                            url: r.getValue({ name: 'url', join: 'file' })
                        });
                    }
                });
            });

            const badge = (text, bg) =>
                `<span style="display:inline-block;padding:1px 8px;margin-left:6px;border-radius:10px;font-size:11px;background:${bg};color:#fff;">${text}</span>`;

            let html = `
<style>
  .ch-wrap{font-family:Arial,Helvetica,sans-serif;font-size:13px;max-width:1100px;margin:8px 0;}
  .ch-item{border:1px solid #d5dbe3;border-radius:6px;margin-bottom:14px;background:#fff;}
  .ch-head{background:#f2f5f9;padding:8px 12px;border-bottom:1px solid #d5dbe3;border-radius:6px 6px 0 0;}
  .ch-subj{font-weight:bold;font-size:14px;}
  .ch-meta{color:#555;margin-top:4px;line-height:18px;}
  .ch-body{padding:12px;overflow-x:auto;word-wrap:break-word;}
  .ch-files{padding:8px 12px;border-top:1px dashed #d5dbe3;background:#fafbfc;}
  .ch-files a{margin-right:14px;}
  .ch-empty{color:#777;padding:10px 0;}
</style>
<div class="ch-wrap">`;

            if (!order.length) {
                html += '<div class="ch-empty">No communications have been logged for this case yet.</div>';
            }

            // Search results cut long rich-text values, so read the full message from the record itself
            order.forEach((id) => {
                try {
                    const rec = record.load({ type: REC_TYPE, id });
                    comms[id].message = rec.getValue({ fieldId: 'custrecord_message' });
                } catch (e) {
                    log.error({ title: 'Load message failed for ' + id, details: e });
                }
            });

            order.forEach((id) => {
                const c = comms[id];
                const recUrl = url.resolveRecord({ recordType: REC_TYPE, recordId: id });
                let badges = '';
                if (c.emailed) badges += badge('Email', '#2f6fb5');
                if (c.phone) badges += badge('Phone Call', '#2e8b57');
                if (c.internal) badges += badge('Internal Only', '#b5522f');

                const fromLine = esc(c.from || '') + (c.fromEmail ? ` &lt;${esc(c.fromEmail)}&gt;` : '');

                html += `
  <div class="ch-item">
    <div class="ch-head">
      <span class="ch-subj">${esc(c.subject || '(no subject)')}</span>${badges}
      <span style="float:right;"><a href="${recUrl}" target="_blank">Open record</a></span>
      <div class="ch-meta">
        <b>Date:</b> ${esc(c.date || '')} ${esc(c.time || '')}<br>
        <b>From:</b> ${fromLine}<br>
        <b>To:</b> ${esc(c.to || '')}
        ${c.cc ? `<br><b>CC:</b> ${esc(c.cc)}` : ''}
        ${c.bcc ? `<br><b>BCC:</b> ${esc(c.bcc)}` : ''}
      </div>
    </div>
    <div class="ch-body"><div>${cleanHtml(c.message)}</div></div>
    <div class="ch-files"><b>Attachments:</b> ${
        c.files.length
            ? c.files.map((f) => `&#128206; <a href="${esc(f.url)}" target="_blank">${esc(f.name)}</a>`).join(' ')
            : '<span style="color:#777;">None</span>'
    }</div>
  </div>`;
            });

            html += '</div>';
            fld.defaultValue = html;
        } catch (e) {
            log.error({ title: 'Case Communication History - beforeLoad', details: e });
        }
    };

    return { beforeLoad };
});
