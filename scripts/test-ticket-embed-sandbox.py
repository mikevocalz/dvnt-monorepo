#!/usr/bin/env python3
"""Real Stripe sandbox acceptance. No mocks. Refuses production hosts/keys.
Configure a disposable staging event, connected test organizer and external test host.
Never writes raw API responses, card/client secrets, email or QR URLs to artifacts.
Stripe test card reference: https://docs.stripe.com/testing#cards
"""
import json, os, re, time, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path
from ticket_embed_sandbox_helpers import sandbox_buyer_email
from playwright.sync_api import sync_playwright, expect
required=['TICKET_EMBED_SANDBOX_HOST_URL','TICKET_EMBED_SANDBOX_ID','TICKET_EMBED_SANDBOX_EMAIL','STRIPE_TEST_SECRET_KEY']
missing=[key for key in required if not os.environ.get(key)]
if missing:
    raise SystemExit('RELEASE BLOCKED: real sandbox purchase is not configured. Missing: '+', '.join(missing))
host_url=os.environ[required[0]]; embed_id=os.environ[required[1]]; email=os.environ[required[2]]; key=os.environ[required[3]]
email=sandbox_buyer_email(email,os.environ.get('GITHUB_RUN_ID',''),os.environ.get('GITHUB_RUN_ATTEMPT','1'))
# Derived addresses must be masked too; GitHub only masks the original secret.
if os.environ.get('GITHUB_ACTIONS')=='true':print('::add-mask::'+email)
production={'dvntapp.live','www.dvntapp.live','dvnt.live','www.dvnt.live'}
assert re.fullmatch(r'(sk|rk)_test_[A-Za-z0-9]+',key),'Only a Stripe TEST key is permitted'
assert re.fullmatch(r'[a-fA-F0-9-]{36}',embed_id),'A disposable embed ID is required'
assert embed_id in Path(__file__).with_name('ticket-embed-sandbox-fixture.sql').read_text(),'TICKET_EMBED_SANDBOX_ID must be the embed kept on sale by ticket-embed-sandbox-fixture.sql'
assert urllib.parse.urlparse(host_url).scheme=='https' and urllib.parse.urlparse(host_url).hostname not in production,'Never run acceptance on production'
def stripe(method,path,params=None,idempotency_key=None):
    body=urllib.parse.urlencode(params).encode() if params is not None else None
    req=urllib.request.Request('https://api.stripe.com/v1'+path,data=body,method=method,
        headers={'Authorization':'Bearer '+key,'Content-Type':'application/x-www-form-urlencoded','Stripe-Version':'2025-02-24.acacia',
                 **({'Idempotency-Key':idempotency_key} if idempotency_key else {})})
    with urllib.request.urlopen(req,timeout=30) as response:return json.load(response)
result={'commit':os.environ.get('GITHUB_SHA','local'),'real_stripe_sandbox':True,'email_test_mode':'resend_delivery_sink','passed':False}
with sync_playwright() as p:
    # A protected Vercel preview admits the automation token through this header. Only the preview hosts get it:
    # a context-wide header would hand the secret to Stripe and the external host and trip their CORS preflights.
    bypass=os.environ.get('TICKET_EMBED_SANDBOX_BYPASS')
    preview_hosts={urllib.parse.urlparse(host_url).hostname}
    def bypass_headers(url):
        return {'x-vercel-protection-bypass':bypass} if bypass and urllib.parse.urlparse(url).hostname in preview_hosts else {}
    browser=p.chromium.launch(headless=True); context=browser.new_context(); page=context.new_page()
    def add_bypass(route):
        extra=bypass_headers(route.request.url)
        route.continue_(headers={**route.request.headers,**extra}) if extra else route.continue_()
    context.route('**/*',add_bypass)
    page.set_default_timeout(60000)
    observed={'checkout':None,'fulfilled':None}
    api_results=[]
    # Only HTTP status codes, never Stripe URLs, request bodies, client
    # secrets, payment IDs or card data. This proves whether a confirm
    # request reached Stripe versus a checkout form stuck before submit.
    stripe_confirm_http=[]
    def observe_stripe_confirmation(response):
        parsed=urllib.parse.urlparse(response.url)
        if (parsed.hostname or '').endswith('.stripe.com') and (
            '/payment_intents/' in parsed.path and parsed.path.endswith('/confirm')
        ) and response.request.method=='POST':
            stripe_confirm_http.append(response.status)
    page.on('response',observe_stripe_confirmation)
    def observe(response):
        if urllib.parse.urlparse(response.url).path!='/embed/api' or response.request.method!='POST':return
        try:
            data=response.json()
            action=(response.request.post_data_json or {}).get('action')
            # Log protocol metadata only, never buyer data, tokens, or payment secrets.
            api_results.append({'action':action,'status':response.status,'state':data.get('state'),'code':data.get('code')})
            if data.get('clientSecret'):observed['checkout']=data
            if data.get('state')=='fulfilled':observed['fulfilled']=data
        except Exception:pass
    page.on('response',observe)
    # Failure evidence without secrets: status and path of every embed API call, and failed requests.
    trail=[]
    page.on('response',lambda r:trail.append(f'{r.status} {r.request.method} {urllib.parse.urlparse(r.url).path}') if urllib.parse.urlparse(r.url).path.startswith('/embed') else None)
    page.on('requestfailed',lambda r:trail.append(f'FAILED {r.method} {urllib.parse.urlparse(r.url).path} {r.failure}'))
    try:
        page.goto(host_url,wait_until='domcontentloaded')
        widget=page.locator(f'[data-dvnt-ticket-embed="{embed_id}"]')
        frame=widget.frame_locator('iframe')
        expect(frame.locator('#dvnt-data')).to_be_attached(timeout=30000)
        descriptor=json.loads(frame.locator('#dvnt-data').text_content())
        assert descriptor.get('testMode') is True,'Refusing to reserve live inventory: descriptor must confirm test mode'
        assert urllib.parse.urlparse(descriptor['siteOrigin']).hostname not in production,'Staging must use a non-production ticket platform'
        # scripts/ticket-embed-sandbox-fixture.sql rolls this event 30 days ahead every day on the staging branch.
        # A start date under a week away means that pg_cron job stopped; say so instead of failing at checkout.
        days_left=(datetime.fromisoformat(descriptor['event']['startDate'].replace('Z','+00:00'))-datetime.now(timezone.utc)).days
        assert days_left>=7,f'Sandbox fixture event starts in {days_left} days: the staging ticket-embed-sandbox-fixture cron job is not running'
        preview_hosts.add(urllib.parse.urlparse(descriptor['siteOrigin']).hostname)
        # The descriptor precedes the deferred widget script. Wait for tierChanged()
        # to populate quantity before filling attendee fields or clicking its button.
        expect(frame.locator('#quantity')).to_have_value('1',timeout=30000)
        frame.locator('#buyer-name').fill('DVNT Sandbox Test')
        frame.locator('#buyer-email').fill(email)
        for field in frame.locator('#attendees input').all():field.fill('Sandbox Attendee')
        frame.get_by_role('button',name='Review total').click()
        pay=frame.get_by_role('button',name=re.compile(r'^Pay \$'))
        try:expect(pay).to_be_visible(timeout=30000)
        except AssertionError:
            print('Widget button:',frame.locator('#continue').text_content(),'| widget error:',frame.locator('#error').text_content())
            print('Embed requests:',*trail[-15:],sep='\n  ');raise
        pay.click()
        deadline=time.monotonic()+60
        while not observed['checkout'] and time.monotonic()<deadline:page.wait_for_timeout(250)
        assert observed['checkout'],'No checkout session returned by the sandbox API'
        assert observed['checkout']['publishableKey'].startswith('pk_test_'),'Refusing to send test-card data to live Stripe'
        assert observed['checkout']['totals']['total']<=5000,'Use a test ticket costing at most $50'
        def field(selectors,value):
            deadline=time.monotonic()+60
            while time.monotonic()<deadline:
                for f in page.frames:
                    if not (urllib.parse.urlparse(f.url).hostname or '').endswith('.stripe.com'):continue
                    # A recognized test email can open Link's verification form.
                    # Stay on the card path instead of requiring an emailed code.
                    skip=f.get_by_role('button',name='Pay without Link',exact=True)
                    if skip.count() and skip.first.is_visible():
                        skip.first.click()
                    target=f.locator(selectors)
                    if target.count() and target.first.is_visible():target.first.fill(value);return
                page.wait_for_timeout(250)
            raise AssertionError('Stripe test payment field did not become available')
        field('input[name="cardNumber"],input[autocomplete="cc-number"]','4242424242424242')
        field('input[name="cardExpiry"],input[autocomplete="cc-exp"]','1239')
        field('input[name="cardCvc"],input[autocomplete="cc-csc"]','123')
        submitted=False
        for f in page.frames:
            if not (urllib.parse.urlparse(f.url).hostname or '').endswith('.stripe.com'):continue
            card_input=f.locator('input[name="cardNumber"]')
            if not card_input.count() or not card_input.first.is_visible():continue
            billing_name=f.locator('input[name="billingName"],input[autocomplete="cc-name"]')
            if billing_name.count() and billing_name.first.is_visible():billing_name.first.fill('DVNT Sandbox Test')
            # Checkout preselects the billing country from the runner's IP. A
            # non-US default rejects the US ZIP below and Pay never submits.
            country=f.locator('select[name="billingCountry"],select[autocomplete="billing country"],select[autocomplete="country"]')
            if country.count() and country.first.is_visible():country.first.select_option('US')
            postal=f.locator('input[name="billingPostalCode"],input[autocomplete="postal-code"]')
            if postal.count() and postal.first.is_visible():postal.first.fill('10001')
            # Link's optional save-details opt-in requires a phone number.
            # This acceptance covers a one-time card payment, not Link enrollment.
            save_details=f.locator('input[name="enableStripePass"]')
            if save_details.count() and save_details.is_checked():save_details.uncheck()
            # Submit the populated card form. Its DOM text also includes a hidden
            # 'Processing' label, so matching raw text would miss the real button.
            button=f.locator('button[type="submit"]')
            if button.count()==1 and button.is_visible():button.click();submitted=True;break
        assert submitted,'Stripe submit button not found; do not bypass checkout by confirming an unrelated PaymentIntent'
        expect(widget.get_by_role('link',name='Open ticket 1')).to_be_visible(timeout=120000)
        assert observed['fulfilled'],'No server-confirmed fulfillment response'
        secret=observed['checkout']['clientSecret']
        session_id=secret.split('_secret_')[0]
        assert re.fullmatch(r'cs_test_[A-Za-z0-9]+',session_id),'Not a test Checkout Session'
        session=stripe('GET','/checkout/sessions/'+session_id)
        assert session['livemode'] is False and session['payment_status']=='paid'
        assert session['client_reference_id']==observed['fulfilled']['orderId']
        assert len(observed['fulfilled']['tickets'])==1,'Expected exactly one issued ticket'
        # This checks the application email send path using Resend's delivery
        # simulator, not delivery to a human inbox. No mailer is mocked.
        # Issuance is committed before the email provider responds. Keep polling
        # this same authenticated attempt until delivery is confirmed separately.
        status_url=descriptor['siteOrigin'].rstrip('/')+'/embed/api'
        host=urllib.parse.urlparse(host_url)
        identity=json.loads(page.evaluate('(key)=>sessionStorage.getItem(key)','dvnt-ticket-checkout-v1:'+embed_id))
        deadline=time.monotonic()+120
        while observed['fulfilled'].get('emailStatus')!='sent' and time.monotonic()<deadline:
            page.wait_for_timeout(2000)
            response=page.request.post(status_url,headers={**bypass_headers(status_url),'Origin':host.scheme+'://'+host.netloc},
                data={'action':'status','embedId':embed_id,**identity})
            if response.ok:
                delivery=response.json()
                if delivery.get('state')=='fulfilled':observed['fulfilled']=delivery
        assert observed['fulfilled'].get('emailStatus')=='sent','Staging ticket email was not confirmed sent within 120 seconds'
        for ticket in observed['fulfilled']['tickets']:
            assert urllib.parse.urlparse(ticket['url']).hostname not in production
            assert page.request.get(ticket['url'],headers=bypass_headers(ticket['url'])).ok,'Issued test ticket cannot be opened'
        refund=stripe('POST','/refunds',{'payment_intent':session['payment_intent']},idempotency_key='dvnt-sandbox-refund-'+session_id)
        assert refund['status']=='succeeded','Sandbox refund did not succeed'
        result.update(passed=True,payment=True,one_order=True,qr_ticket=True,email_delivery=True,refund=True)
    finally:
        if not result['passed']:
            print('Sandbox API results:',json.dumps(api_results))
            if observed['fulfilled']:print('Fulfillment:',len(observed['fulfilled'].get('tickets',[])),'tickets; email status:',observed['fulfilled'].get('emailStatus'))
            print('Stripe payment confirm HTTP statuses:',stripe_confirm_http)
            if observed['checkout']:
                session_id=observed['checkout']['clientSecret'].split('_secret_')[0]
                if re.fullmatch(r'cs_test_[A-Za-z0-9]+',session_id):
                    try:
                        session=stripe('GET','/checkout/sessions/'+session_id)
                        print('Stripe session status:',session.get('status'),'payment status:',session.get('payment_status'))
                        pi_id=session.get('payment_intent')
                        if isinstance(pi_id,str) and re.fullmatch(r'pi_[A-Za-z0-9]+',pi_id):
                            pi=stripe('GET','/payment_intents/'+pi_id)
                            error=pi.get('last_payment_error') or {}
                            def safe_code(value):
                                return value if isinstance(value,str) and re.fullmatch(r'[a-z0-9_]{1,64}',value) else None
                            print('Stripe PaymentIntent status:',pi.get('status'),
                                  'last error code:',safe_code(error.get('code')),
                                  'decline code:',safe_code(error.get('decline_code')))
                        else:
                            print('No Stripe PaymentIntent attached to open Checkout session')
                        if session.get('livemode') is False and session.get('payment_status')=='paid':
                            refund=stripe('POST','/refunds',{'payment_intent':session['payment_intent']},idempotency_key='dvnt-sandbox-refund-'+session_id)
                            print('Failed acceptance test refund:',refund.get('status'))
                        # Only cancel this run's verified, unpaid test session. The
                        # normal cancel endpoint expires Stripe before releasing inventory.
                        if session.get('livemode') is False and session.get('status')=='open' and session.get('payment_status')=='unpaid':
                            cancel=widget.get_by_role('button',name='Cancel checkout',exact=True)
                            if cancel.count() and cancel.is_visible():
                                cancel.click()
                                expect(frame.locator('#quantity')).to_have_value('1',timeout=30000)
                                print('Abandoned sandbox checkout cancelled')
                    except Exception as error:print('Sandbox status/cleanup failed:',type(error).__name__)
            for f in page.frames:
                if not (urllib.parse.urlparse(f.url).hostname or '').endswith('.stripe.com'):continue
                try:
                    print('Stripe form state:',f.locator('input').evaluate_all('(inputs)=>inputs.map(i=>({name:i.name,type:i.type,empty:!i.value,valid:i.validity.valid,invalid:i.getAttribute("aria-invalid")}))'))
                    print('Stripe submit buttons:',f.locator('button[type="submit"]').all_text_contents())
                    print('Stripe selects:',f.locator('select').evaluate_all('(selects)=>selects.map(s=>({name:s.name,value:s.value}))'))
                except Exception:pass
            print('Embed requests:',*trail[-15:],sep='\n  ')
        browser.close()
        Path('ticket-embed-sandbox-result.json').write_text(json.dumps(result,indent=2))
print('PASS: real sandbox payment, server-confirmed order, QR access, email delivery and refund. No live transaction.')

