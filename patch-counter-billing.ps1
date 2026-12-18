
$ErrorActionPreference = 'Stop'
$files = @(
  'public\admin\index.html',
  'windows-admin\app\index.html'
)

foreach ($f in $files) {
  if (!(Test-Path $f)) { throw "Missing file: $f" }
}

$backup = 'backup-counter-billing-ui-20261218'
if (Test-Path $backup) { throw "Backup folder already exists: $backup" }

New-Item -ItemType Directory -Path $backup | Out-Null

foreach ($f in $files) {
  $dest = Join-Path $backup ([IO.Path]::GetFileName((Split-Path $f -Parent)) + '-' + [IO.Path]::GetFileName($f))
  Copy-Item $f $dest
  $originalHash = (Get-FileHash $f -Algorithm SHA256).Hash
  $backupHash = (Get-FileHash $dest -Algorithm SHA256).Hash
  if ($originalHash -ne $backupHash) { throw "Backup verification failed: $f" }
}

Write-Host "Verified backup: $backup" -ForegroundColor Green

$css = @'
/* Counter Billing */
.pos-shell{padding:12px}
.pos-products{display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:8px}
.pos-product,.pos-panel{background:var(--card);border:1px solid var(--line);padding:12px}
.pos-product button{width:100%;margin-top:8px}
.pos-layout{display:grid;grid-template-columns:1.2fr 1fr;gap:12px}
.pos-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;padding:12px}
.pos-fields input,.pos-fields select,.pos-search,.pos-qty{width:100%;min-width:0;padding:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
.pos-cart{width:100%;border-collapse:collapse}
.pos-cart td,.pos-cart th{padding:8px;border-bottom:1px solid var(--line);text-align:left}
.pos-cart button{padding:5px 9px}
.pos-total{font-size:19px;font-weight:700;text-align:right;padding:12px}
.pos-muted{color:var(--mute);font-size:12px}
.pos-receipt{background:var(--card);padding:18px;margin:12px 0;border:1px dashed var(--line)}
.pos-actions{display:flex;gap:8px;flex-wrap:wrap;padding:12px}
.pos-actions button{padding:9px 14px}
@media(max-width:760px){.pos-layout{grid-template-columns:1fr}.pos-shell{padding:4px}.pos-cart{font-size:12px}}
@media print{
  body.pos-printing *{visibility:hidden!important}
  body.pos-printing #posReceipt,body.pos-printing #posReceipt *{visibility:visible!important}
  body.pos-printing #posReceipt{position:absolute;left:0;top:0;width:100%;border:0}
}
'@

$js = @'
/* Counter Billing module */
let posCart={},posSalesData={sales:[],items:[],payments:[]},posReceiptData=null;
const posMoney=n=>'₹'+(+n||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const posRequestId=()=>('POS-'+(crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2)));
const posItems=()=>Object.values(posCart);
const posPreview=()=>R(posItems().reduce((s,x)=>s+x.qty*x.product.p,0));
const posEsc=x=>esc(String(x??''));

async function loadPosSales(){
  const d=await BBApi.admin('/api/admin/pos-sales');
  posSalesData=d||{sales:[],items:[],payments:[]};
  return posSalesData;
}

const counterBilling=()=>{
  const products=P.filter(p=>!p.off&&p.s>0);
  const customers=DB.u||[];
  const items=posItems();
  const total=posPreview();
  const selected=customers.find(u=>String(u.id)===String(window.posCustomerId||'' ));
  const productHtml=products.slice(0,60).map(p=>`
    <div class="pos-product">
      <b>${posEsc(p.e)} ${posEsc(p.n)}</b>
      <div>${posMoney(p.p)}</div>
      <small class="pos-muted">Stock: ${p.s} · GST rate: ${p.g??18}%</small>
      <button class="add" data-do="pos-add" data-id="${p.id}">Add to cart</button>
    </div>`).join('');
  const cartHtml=items.length?items.map(x=>`
    <tr>
      <td>${posEsc(x.product.n)}</td>
      <td><input class="pos-qty" type="number" min="1" max="${x.product.s}" value="${x.qty}" data-ch="pos-qty" data-id="${x.product.id}"></td>
      <td>${posMoney(x.product.p)}</td>
      <td>${posMoney(x.qty*x.product.p)}</td>
      <td><button data-do="pos-remove" data-id="${x.product.id}">Remove</button></td>
    </tr>`).join(''):'<tr><td colspan="5">Cart is empty.</td></tr>';
  const history=(posSalesData.sales||[]).map(s=>`
    <tr>
      <td>${posEsc(s.invoice_no)}</td>
      <td>${posEsc(s.customer_name||'Walk-in')}</td>
      <td>${posMoney(s.total)}</td>
      <td>${posMoney(s.paid)}</td>
      <td>${posMoney(s.due)}</td>
      <td>${posEsc(s.payment_status)}</td>
      <td>${+s.due>0?`
        <input id="pos-collect-${s.id}" type="number" min="0.01" max="${s.due}" step="0.01" placeholder="Amount" style="width:90px">
        <select id="pos-method-${s.id}"><option>CASH</option><option>UPI</option><option>CARD</option></select>
        <button data-do="pos-collect" data-id="${s.id}">Collect</button>`:'Paid'}</td>
    </tr>`).join('');
  return `<div class="pos-shell">
    ${sec('Counter Billing','<div class="pos-actions"><button data-do="pos-refresh">Refresh data</button><span class="pos-muted">Prices and stock are verified by the server when a sale is submitted.</span></div>')}
    <div class="pos-layout">
      <div>
        ${sec('Find products',`<div style="padding:12px"><input id="posSearch" class="pos-search" placeholder="Search product name or product ID"></div><div id="posProductList" class="pos-products">${productHtml}</div>`)}
      </div>
      <div>
        ${sec('Customer',`<div class="pos-fields">
          <select id="posCustomer" class="pos-search">
            <option value="">Walk-in customer</option>
            ${customers.map(u=>`<option value="${posEsc(u.id)}" ${String(u.id)===String(window.posCustomerId||'')?'selected':''}>${posEsc(u.name)} · ${posEsc(u.ph||'')}</option>`).join('')}
          </select>
          <input id="posName" placeholder="Walk-in name">
          <input id="posPhone" placeholder="Phone">
          <input id="posAddress" placeholder="Address">
          <input id="posGstin" placeholder="Customer GSTIN (optional)">
        </div><div class="pos-muted" style="padding:0 12px 12px">Registered customers can have partial or unpaid balances. Walk-in sales must be paid in full.</div>`)}
        ${sec('Cart',`<div style="overflow-x:auto"><table class="pos-cart"><thead><tr><th>Product</th><th>Qty</th><th>Rate</th><th>Amount</th><th></th></tr></thead><tbody>${cartHtml}</tbody></table></div><div class="pos-total">Preview total: ${posMoney(total)}</div>`)}
        ${sec('Payments',`<div class="pos-fields">
          <label>Cash (₹)<input id="posCash" type="number" min="0" step="0.01" value="${total?total:0}"></label>
          <label>UPI (₹)<input id="posUpi" type="number" min="0" step="0.01" value="0"></label>
          <label>Card (₹)<input id="posCard" type="number" min="0" step="0.01" value="0"></label>
        </div><div class="pos-actions"><button class="add" data-do="pos-sale">Complete sale and generate invoice</button></div>`)}
      </div>
    </div>
    ${posReceiptData?`<div id="posReceipt" class="pos-receipt">
      <h2>Events</h2><p>Events is a subsidiary of Buddies &amp; Bites</p>
      <h3>POS Receipt</h3>
      <p>Invoice: <b>${posEsc(posReceiptData.invoice_no)}</b></p>
      <p>Customer: ${posEsc(posReceiptData.customer_name||'Walk-in')}</p>
      <p>Total: <b>${posMoney(posReceiptData.total)}</b></p>
      <p>Paid: ${posMoney(posReceiptData.paid)} · Due: ${posMoney(posReceiptData.due)}</p>
      <p>Status: ${posEsc(posReceiptData.payment_status)}</p>
      <p class="pos-muted">Tax treatment follows the current POS billing settings.</p>
      <button data-do="pos-print">Print receipt</button>
    </div>`:''}
    ${sec('Recent counter sales',`<div style="overflow-x:auto"><table class="pos-cart"><thead><tr><th>Invoice</th><th>Customer</th><th>Total</th><th>Paid</th><th>Due</th><th>Status</th><th>Collect due</th></tr></thead><tbody>${history||'<tr><td colspan="7">No counter sales found.</td></tr>'}</tbody></table></div>`)}
  </div>`;
};

function posUpdateProductSearch(){
  const input=$('#posSearch'),list=$('#posProductList');
  if(!input||!list)return;
  const q=input.value.trim().toLowerCase();
  list.innerHTML=P.filter(p=>!p.off&&p.s>0&&(!q||p.n.toLowerCase().includes(q)||String(p.id)===q)).slice(0,60).map(p=>`
    <div class="pos-product"><b>${posEsc(p.e)} ${posEsc(p.n)}</b>
    <div>${posMoney(p.p)}</div><small class="pos-muted">Stock: ${p.s}</small>
    <button class="add" data-do="pos-add" data-id="${p.id}">Add to cart</button></div>`).join('')||'<p>No matching products.</p>';
}

function posBuildPayments(){
  const payments=[];
  for(const [id,method] of [['posCash','CASH'],['posUpi','UPI'],['posCard','CARD']]){
    const amount=+($('#'+id)?.value||0);
    if(amount>0)payments.push({method,amount});
  }
  return payments;
}

function posPrint(){
  if(!posReceiptData)return;
  document.body.classList.add('pos-printing');
  window.print();
  setTimeout(()=>document.body.classList.remove('pos-printing'),500);
}

$('#vadmin').addEventListener('input',e=>{
  if(e.target.id==='posSearch')posUpdateProductSearch();
});

$('#vadmin').addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='posCustomer'){
    window.posCustomerId=t.value;
    const u=DB.u.find(x=>String(x.id)===String(t.value));
    if(u){
      $('#posName').value=u.name||'';
      $('#posPhone').value=u.ph||'';
      $('#posAddress').value=u.bill||u.ship||'';
      $('#posGstin').value=u.gst||'';
    }
  }
  if(t.dataset.ch==='pos-qty'){
    const p=P[+t.dataset.id],qty=Math.floor(+t.value);
    if(!p||!Number.isSafeInteger(qty)||qty<1||qty>p.s){toast('Enter a valid quantity within available stock');draw();return}
    posCart[p.id].qty=qty;draw();
  }
});

$('#vadmin').addEventListener('click',async e=>{
  const b=e.target.closest('button');
  if(!b||!b.dataset.do)return;
  const d=b.dataset.do,id=+b.dataset.id;
  if(d==='pos-add'){
    const p=P[id];if(!p||p.off||p.s<1)return toast('Product unavailable');
    const next=(posCart[id]?.qty||0)+1;
    if(next>p.s)return toast('Quantity exceeds available stock');
    posCart[id]={product:p,qty:next};draw();return;
  }
  if(d==='pos-remove'){delete posCart[id];draw();return}
  if(d==='pos-refresh'){
    try{await loadAdminData();await loadPosSales();draw();toast('Counter data refreshed')}
    catch(x){toast(x.message||'Could not refresh counter data')}
    return;
  }
  if(d==='pos-sale'){
    const items=posItems();
    if(!items.length)return toast('Add products to the cart first');
    const customerId=$('#posCustomer').value;
    const payments=posBuildPayments();
    const paid=R(payments.reduce((s,x)=>s+x.amount,0));
    const registered=!!customerId;
    if(!payments.length)return toast('Enter at least one payment amount');
    if(payments.length>3)return toast('Maximum three payment methods');
    if(!registered&&Math.abs(paid-posPreview())>0.009)return toast('Walk-in customer must pay the full amount');
    if(paid>posPreview()+0.009)return toast('Payment exceeds the preview total');
    const body={
      request_id:posRequestId(),
      items:items.map(x=>({product_id:x.product.id,quantity:x.qty})),
      payments
    };
    if(registered)body.customer_id=customerId;
    else{
      body.customer_name=$('#posName').value.trim()||'Walk-in';
      body.customer_phone=$('#posPhone').value.trim();
      body.customer_address=$('#posAddress').value.trim();
      body.customer_gstin=$('#posGstin').value.trim();
    }
    b.disabled=true;
    try{
      const result=await BBApi.admin('/api/admin/pos-sale',body);
      posReceiptData={
        invoice_no:result.invoice_no,total:result.total,paid:result.paid,
        due:result.due,payment_status:result.payment_status,
        customer_name:registered?(DB.u.find(x=>String(x.id)===String(customerId))?.name||'Registered customer'):body.customer_name
      };
      posCart={};
      await loadAdminData();
      await loadPosSales();
      draw();
      toast('Sale saved: '+result.invoice_no);
    }catch(x){b.disabled=false;toast(x.message||'Could not complete sale')}
    return;
  }
  if(d==='pos-collect'){
    const amount=+$('#pos-collect-'+id)?.value;
    const method=$('#pos-method-'+id)?.value;
    if(!(amount>0))return toast('Enter a valid collection amount');
    b.disabled=true;
    try{
      await BBApi.admin('/api/admin/pos-payment',{
        request_id:posRequestId(),sale_id:id,amount,method
      });
      await loadPosSales();
      draw();
      toast('Due payment recorded');
    }catch(x){b.disabled=false;toast(x.message||'Could not collect payment')}
    return;
  }
  if(d==='pos-print'){posPrint();return}
});

'@

foreach ($f in $files) {
  $content = [IO.File]::ReadAllText((Resolve-Path $f))

  if ($content.Contains('/* Counter Billing module */')) {
    throw "Counter Billing patch already exists in $f"
  }

  $styleMarker = '</style>'
  $styleAt = $content.IndexOf($styleMarker)
  if ($styleAt -lt 0) { throw "CSS insertion point missing in $f" }
  $content = $content.Insert($styleAt, $css + "`r`n")

  $navMarker = 'const NAV='
  if (($content.Split([string[]]@($navMarker),[StringSplitOptions]::None).Length - 1) -ne 1) {
    throw "Expected exactly one NAV marker in $f"
  }
  $content = $content.Replace($navMarker, $js + "`r`n" + $navMarker)

  $oldNav = "['admin-billing','Billing',billing]"
  if (!$content.Contains($oldNav)) { throw "Billing navigation entry missing in $f" }
  $content = $content.Replace($oldNav, "['admin-pos','Counter Billing',counterBilling],"+$oldNav)

  [IO.File]::WriteAllText((Resolve-Path $f), $content, [Text.UTF8Encoding]::new($false))
  Write-Host "Patched $f" -ForegroundColor Green
}

Write-Host "`nPatch applied. Running static checks..." -ForegroundColor Cyan

$index = 0
foreach ($f in $files) {
  $index++
  $content = [IO.File]::ReadAllText((Resolve-Path $f))
  $matches = [regex]::Matches($content, '(?s)<script(?:\s[^>]*)?>(.*?)</script>')
  if ($matches.Count -lt 2) { throw "Could not locate inline admin scripts in $f" }

  $script = $matches[$matches.Count - 1].Groups[1].Value
  $temp = Join-Path $env:TEMP "events-counter-billing-$index.js"
  [IO.File]::WriteAllText($temp, $script, [Text.UTF8Encoding]::new($false))
  & node --check $temp
  if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed: $f" }
  Remove-Item $temp -Force
  Write-Host "JavaScript syntax OK: $f" -ForegroundColor Green
}

Write-Host "`nCompleted. No deployment or POS transactions were performed." -ForegroundColor Green
