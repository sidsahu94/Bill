// frontend/js/pdfEngine.js

/**
 * Generates a typeset GST Tax Invoice PDF matching the Forest Green, Bronze & Warm Ivory identity.
 * @param {Object} invoiceData - The bill object
 * @param {String} action - 'download' to save file, 'print' to open in new tab
 */
window.generateProfessionalPDF = async function (invoiceData, action = 'download') {
  const { jsPDF } = window.jspdf;

  let biz = {
    name: 'Business Entity',
    gstin: '',
    address: '',
    invoiceTemplate: 'classic',
    invoiceFooter: '',
  };
  try {
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch('/api/settings', { headers });
    if (res.ok) {
      const data = await res.json();
      if (data) biz = { ...biz, ...data };
    }
  } catch (e) {
    console.warn('Could not load business settings for PDF');
  }

  const template = invoiceData.templateOverride || biz.invoiceTemplate || 'classic';
  const items = invoiceData.items || [];
  const forestGreen = [27, 67, 50];
  const bronzeColor = [142, 99, 39];
  const charcoalInk = [28, 32, 30];
  const slateMuted = [75, 82, 77];
  const ivoryTint = [247, 244, 238];
  const isIgst = invoiceData.taxType === 'IGST';

  if (template === 'thermal') {
    const receiptHeight = Math.max(145, 92 + items.length * 10);
    const tDoc = new jsPDF({ unit: 'mm', format: [80, receiptHeight] });
    tDoc.setFont('helvetica', 'bold');
    tDoc.setFontSize(11);
    tDoc.setTextColor(...charcoalInk);
    tDoc.text(String(biz.name || 'Business Entity').toUpperCase(), 40, 10, { align: 'center' });

    tDoc.setFont('helvetica', 'normal');
    tDoc.setFontSize(7.5);
    tDoc.setTextColor(...slateMuted);
    let y = 15;
    if (biz.gstin) {
      tDoc.text(`GSTIN: ${biz.gstin}`, 40, y, { align: 'center' });
      y += 4;
    }
    if (biz.address) {
      const lines = tDoc.splitTextToSize(biz.address, 70);
      tDoc.text(lines, 40, y, { align: 'center' });
      y += lines.length * 3.5;
    }
    y += 2;
    tDoc.line(4, y, 76, y);
    y += 4;
    tDoc.setTextColor(...charcoalInk);
    tDoc.setFont('helvetica', 'bold');
    tDoc.text(`Inv: ${invoiceData.invoiceNumber || 'N/A'}`, 4, y);
    tDoc.setFont('helvetica', 'normal');
    tDoc.text(new Date(invoiceData.date || Date.now()).toLocaleDateString('en-IN'), 76, y, { align: 'right' });
    y += 4;
    const custName = invoiceData.customer?.name || 'Walk-in Customer';
    tDoc.text(`Cust: ${custName.slice(0, 32)}`, 4, y);
    y += 3;
    tDoc.line(4, y, 76, y);
    y += 4;

    let rawSubtotal = 0;
    let totalTax = 0;
    items.forEach((item) => {
      const qty = Number(item.qty || 0);
      const price = Number(item.price || 0);
      const gstPct = Number(item.gst || 0);
      const sub = qty * price;
      const tax = sub * (gstPct / 100);
      rawSubtotal += sub;
      totalTax += tax;

      tDoc.setFont('helvetica', 'bold');
      tDoc.text(String(item.name || item.sku || 'Item').slice(0, 30), 4, y);
      y += 3.8;
      tDoc.setFont('helvetica', 'normal');
      tDoc.text(`${qty} x Rs ${price.toFixed(2)} (GST ${gstPct}%)`, 4, y);
      tDoc.text(`Rs ${(sub + tax).toFixed(2)}`, 76, y, { align: 'right' });
      y += 5;
    });

    tDoc.line(4, y, 76, y);
    y += 4;
    const discountVal = Number(invoiceData.discount || 0);
    const discountType = invoiceData.discountType || 'flat';
    const preDiscount = rawSubtotal + totalTax;
    const discountAmount = discountType === 'percentage' ? preDiscount * (discountVal / 100) : discountVal;
    const grandTotal = Number(invoiceData.totalAmount || Math.max(0, preDiscount - discountAmount));

    tDoc.text(`Subtotal: Rs ${rawSubtotal.toFixed(2)}`, 4, y);
    y += 4;
    tDoc.text(`${isIgst ? 'IGST' : 'CGST+SGST'}: Rs ${totalTax.toFixed(2)}`, 4, y);
    y += 4;
    if (discountAmount > 0) {
      tDoc.text(`Discount: -Rs ${discountAmount.toFixed(2)}`, 4, y);
      y += 4;
    }
    tDoc.setFont('helvetica', 'bold');
    tDoc.setFontSize(9.5);
    tDoc.text('TOTAL:', 4, y + 1);
    tDoc.text(`Rs ${grandTotal.toFixed(2)}`, 76, y + 1, { align: 'right' });
    y += 8;
    tDoc.setFont('helvetica', 'normal');
    tDoc.setFontSize(7);
    tDoc.setTextColor(...slateMuted);
    const footLines = tDoc.splitTextToSize(biz.invoiceFooter || 'Thank you for shopping with us.', 70);
    tDoc.text(footLines, 40, y, { align: 'center' });

    const filename = `${invoiceData.invoiceNumber || 'Invoice'}.pdf`;
    if (action === 'print') {
      tDoc.autoPrint();
      const blobUrl = URL.createObjectURL(tDoc.output('blob'));
      window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } else {
      tDoc.save(filename);
    }
    return;
  }

  const doc = new jsPDF();
  const isExec = template === 'executive';

  // Top Header Rule Band
  doc.setFillColor(...(isExec ? forestGreen : ivoryTint));
  doc.rect(0, 0, 210, 56, 'F');
  doc.setDrawColor(...(isExec ? bronzeColor : forestGreen));
  doc.setLineWidth(isExec ? 1.2 : 0.8);
  doc.line(14, 56, 196, 56);

  doc.setFontSize(18);
  doc.setTextColor(...(isExec ? ivoryTint : forestGreen));
  doc.setFont('helvetica', 'bold');
  doc.text(String(biz.name || 'Business Entity').toUpperCase(), 14, 20);

  doc.setFontSize(9);
  doc.setTextColor(...(isExec ? [225, 222, 212] : slateMuted));
  doc.setFont('helvetica', 'normal');
  let startY = 27;
  if (biz.gstin) {
    doc.text(`GSTIN: ${biz.gstin}`, 14, startY);
    startY += 5;
  }
  if (biz.address) {
    const splitAddress = doc.splitTextToSize(biz.address, 82);
    doc.text(splitAddress, 14, startY);
  }

  doc.setFontSize(15);
  doc.setTextColor(...(isExec ? [230, 195, 130] : bronzeColor));
  doc.setFont('helvetica', 'bold');
  doc.text('TAX INVOICE', 196, 20, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...(isExec ? [225, 222, 212] : slateMuted));
  doc.text('Invoice #:', 132, 29);
  doc.text('Issue Date:', 132, 35);
  doc.text('Payment:', 132, 41);
  doc.text('Tax Regime:', 132, 47);

  doc.setTextColor(...(isExec ? [255, 255, 255] : charcoalInk));
  doc.setFont('helvetica', 'bold');
  doc.text(invoiceData.invoiceNumber || 'N/A', 196, 29, { align: 'right' });
  doc.text(
    new Date(invoiceData.date || Date.now()).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
    196,
    35,
    { align: 'right' }
  );
  const statusLabel = invoiceData.paymentStatus || 'Paid';
  doc.text(`${String(invoiceData.paymentMethod || 'Cash').toUpperCase()} (${statusLabel.toUpperCase()})`, 196, 41, {
    align: 'right',
  });
  doc.text(isIgst ? 'IGST (Inter-state)' : 'CGST + SGST (Intra-state)', 196, 47, { align: 'right' });

  // Recipient section
  doc.setFontSize(8.5);
  doc.setTextColor(...bronzeColor);
  doc.setFont('helvetica', 'bold');
  doc.text('BILLED TO', 14, 65);

  doc.setFontSize(11);
  doc.setTextColor(...charcoalInk);
  const cust = invoiceData.customer || {};
  doc.text(cust.name || 'Standard Walk-in Customer', 14, 71);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateMuted);
  let custY = 77;
  if (cust.contact) {
    doc.text(`Phone: ${cust.contact}`, 14, custY);
    custY += 5;
  }
  if (cust.gstin) {
    doc.text(`GSTIN: ${cust.gstin}`, 14, custY);
    custY += 5;
  }
  if (cust.address) {
    const splitCustAddr = doc.splitTextToSize(cust.address, 85);
    doc.text(splitCustAddr, 14, custY);
    custY += splitCustAddr.length * 4 + 2;
  }

  let rawSubtotal = 0;
  let totalTax = 0;

  const tableBody = items.map((item, index) => {
    const qty = Number(item.qty || 0);
    const price = Number(item.price || 0);
    const gstPct = Number(item.gst || 0);

    const itemSub = qty * price;
    const itemTax = itemSub * (gstPct / 100);
    const itemTotal = itemSub + itemTax;

    rawSubtotal += itemSub;
    totalTax += itemTax;

    const taxCol = isIgst
      ? `${gstPct.toFixed(1)}%`
      : `${(gstPct / 2).toFixed(1)}% / ${(gstPct / 2).toFixed(1)}%`;

    return [
      index + 1,
      item.name || item.sku || 'Item',
      item.hsn || '-',
      `Rs ${price.toFixed(2)}`,
      qty,
      `Rs ${itemSub.toFixed(2)}`,
      taxCol,
      `Rs ${itemTotal.toFixed(2)}`,
    ];
  });

  doc.autoTable({
    startY: Math.max(92, custY + 6),
    head: [['#', 'Description', 'HSN', 'Rate', 'Qty', 'Taxable', isIgst ? 'IGST' : 'CGST / SGST', 'Total']],
    body: tableBody,
    theme: 'plain',
    headStyles: { fillColor: forestGreen, textColor: 255, fontStyle: 'bold', halign: 'center' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'right' },
      4: { halign: 'center', cellWidth: 12 },
      5: { halign: 'right' },
      6: { halign: 'center', textColor: slateMuted },
      7: { halign: 'right', fontStyle: 'bold', textColor: charcoalInk },
    },
    styles: { fontSize: 8.5, cellPadding: 4, textColor: charcoalInk },
    alternateRowStyles: { fillColor: ivoryTint },
  });

  const finalY = doc.lastAutoTable.finalY + 12;
  const discountVal = Number(invoiceData.discount || 0);
  const discountType = invoiceData.discountType || 'flat';
  const preDiscount = rawSubtotal + totalTax;
  const discountAmount = discountType === 'percentage' ? preDiscount * (discountVal / 100) : discountVal;
  const grandTotal = Number(invoiceData.totalAmount || Math.max(0, preDiscount - discountAmount));

  if (invoiceData.notes) {
    doc.setFontSize(8.5);
    doc.setTextColor(...bronzeColor);
    doc.setFont('helvetica', 'bold');
    doc.text('Notes / Terms:', 14, finalY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...slateMuted);
    const splitNotes = doc.splitTextToSize(String(invoiceData.notes), 105);
    doc.text(splitNotes, 14, finalY + 5);
  }

  const totalsX = 132;
  const valuesX = 196;

  doc.setFontSize(9);
  doc.setTextColor(...slateMuted);
  doc.text('Taxable Amount:', totalsX, finalY);
  if (isIgst) {
    doc.text('IGST:', totalsX, finalY + 6);
  } else {
    doc.text(`CGST + SGST:`, totalsX, finalY + 6);
  }
  if (discountAmount > 0) {
    const label = discountType === 'percentage' ? `Discount (${discountVal}%):` : 'Discount:';
    doc.text(label, totalsX, finalY + 12);
  }

  doc.setTextColor(...charcoalInk);
  doc.text(`Rs ${rawSubtotal.toFixed(2)}`, valuesX, finalY, { align: 'right' });
  doc.text(
    isIgst ? `Rs ${totalTax.toFixed(2)}` : `Rs ${(totalTax / 2).toFixed(2)} + ${(totalTax / 2).toFixed(2)}`,
    valuesX,
    finalY + 6,
    { align: 'right' }
  );
  if (discountAmount > 0) {
    doc.setTextColor(168, 46, 46);
    doc.text(`- Rs ${discountAmount.toFixed(2)}`, valuesX, finalY + 12, { align: 'right' });
  }

  const boxY = finalY + (discountAmount > 0 ? 18 : 12);
  doc.setFillColor(...ivoryTint);
  doc.setDrawColor(...bronzeColor);
  doc.setLineWidth(0.5);
  doc.rect(totalsX - 4, boxY, 68, 12, 'FD');

  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...forestGreen);
  doc.text('GRAND TOTAL:', totalsX, boxY + 8);
  doc.text(`Rs ${grandTotal.toFixed(2)}`, valuesX - 2, boxY + 8, { align: 'right' });

  const pageHeight = doc.internal.pageSize.height;
  doc.setDrawColor(...slateMuted);
  doc.line(150, pageHeight - 32, 196, pageHeight - 32);
  doc.setFontSize(9);
  doc.setTextColor(...charcoalInk);
  doc.setFont('helvetica', 'bold');
  doc.text('Authorized Signatory', 196, pageHeight - 26, { align: 'right' });

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateMuted);
  doc.text(biz.invoiceFooter || 'Computer-generated tax invoice · Smart Billing Ledger', 14, pageHeight - 18);

  const filename = `${invoiceData.invoiceNumber || 'Invoice'}.pdf`;

  if (action === 'print') {
    doc.autoPrint();
    const blob = doc.output('blob');
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } else {
    doc.save(filename);
  }
};
