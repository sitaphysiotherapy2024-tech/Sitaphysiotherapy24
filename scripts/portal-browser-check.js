import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base="http://127.0.0.1:8788";
const results=[];
const errors=[];
const sizes=[
  ["desktop",{width:1920,height:1080}],
  ["laptop",{width:1366,height:768}],
  ["tablet",{width:768,height:1024}],
  ["mobile",{width:390,height:844}],
  ["small-mobile",{width:360,height:640}]
];
const portals=[
  {name:"super-admin",path:"/super-admin/login/",role:"admin",username:"synthetic.owner",password:"Synthetic-Owner-Password-Only"},
  {name:"doctor",path:"/doctor/login/",role:"doctor"},
  {name:"staff",path:"/staff-login/",role:"staff"}
];
const browser=await chromium.launch({headless:true,executablePath:"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
try {
  const context=await browser.newContext({viewport:sizes[0][1]});
  const api=await context.newPage();
  const home=await context.newPage();
  await home.goto(base+"/",{waitUntil:"networkidle"});
  assert.match(await home.title(),/Sita Physiotherapy Clinic/);
  assert.equal(await home.locator(".pubnav").evaluate(element=>getComputedStyle(element).display),"flex","public navigation CSS");
  assert.equal(await home.locator('a[href="/staff-login/"]').count(),0,"public homepage must not link to staff login");
  assert.equal(await home.locator('a[href="/super-admin/login/"]').count(),0,"public homepage must not link to Super Admin login");
  await home.close();
  const adminResponse=await api.request.post(base+"/api/auth/admin",{headers:{Origin:base},data:{username:"synthetic.owner",password:"Synthetic-Owner-Password-Only"}});
  assert.equal(adminResponse.status(),200,"synthetic local Super Admin must be available");
  const cookie=(await adminResponse.headers())["set-cookie"].split(";")[0];
  const suffix=Date.now().toString(36);
  for(const [role,mobile] of [["doctor","9000000012"],["staff","9000000013"]]) {
    const response=await api.request.post(base+"/api/staff",{headers:{Origin:base,Cookie:cookie},data:{
      action:"create",email:role+"."+suffix+"@example.test",fullName:"Browser Synthetic "+role,
      mobile,username:"browser."+role+"."+suffix,active:true,role,modules:["patientsView"]
    }});
    assert.equal(response.status(),201,await response.text());
    const account=await response.json();
    portals.find(portal=>portal.role===role).username=account.username;
    portals.find(portal=>portal.role===role).password=account.temporaryPassword;
  }
  await mkdir("test-results/portal-screenshots",{recursive:true});
  for(const portal of portals) {
    const page=await context.newPage();
    page.on("console",message=>{if(message.type()==="error"&&!message.text().includes("Failed to load resource"))errors.push(portal.name+": "+message.text())});
    page.on("pageerror",error=>errors.push(portal.name+": "+error.message));
    page.on("requestfailed",request=>{if(request.failure()?.errorText!=="net::ERR_ABORTED")errors.push(portal.name+" failed "+request.url()+" "+request.failure()?.errorText)});
    const networkErrors=[];
    page.on("response",response=>{
      if(response.status()>=400 && !response.url().includes("/api/auth/"))
        networkErrors.push(response.status()+" "+response.url());
    });
    for(const [label,viewport] of sizes) {
      await page.setViewportSize(viewport);
      const response=await page.goto(base+portal.path,{waitUntil:"networkidle"});
      assert.equal(response.status(),200,portal.path);
      await page.locator("#credentials").waitFor();
      const visual=await page.evaluate(()=>{
        const card=document.querySelector(".access-card");
        const rect=card.getBoundingClientRect();
        const body=getComputedStyle(document.body);
        const cardStyle=getComputedStyle(card);
        const input=getComputedStyle(document.querySelector("#username"));
        const button=getComputedStyle(document.querySelector("#submit"));
        return {bodyBackground:body.backgroundImage,cardBackground:cardStyle.backgroundColor,
          cardWidth:rect.width,cardLeft:rect.left,cardTop:rect.top,cardBottom:rect.bottom,
          viewportWidth:innerWidth,viewportHeight:innerHeight,scrollWidth:document.documentElement.scrollWidth,
          inputBorder:input.borderTopWidth,inputHeight:document.querySelector("#username").getBoundingClientRect().height,
          buttonBackground:button.backgroundColor,buttonHeight:document.querySelector("#submit").getBoundingClientRect().height,
          logoLoaded:document.querySelector(".access-brand img").naturalWidth>0};
      });
      assert.notEqual(visual.bodyBackground,"none",portal.name+" body background "+label);
      assert.ok(visual.cardWidth>300 && visual.cardWidth<=viewport.width,portal.name+" card sizing "+label);
      assert.ok(Math.abs((visual.cardLeft+visual.cardWidth/2)-visual.viewportWidth/2)<3,portal.name+" horizontal centering "+label);
      assert.ok(visual.inputHeight>=42 && visual.inputBorder!=="0px",portal.name+" input style "+label);
      assert.ok(visual.buttonHeight>=46 && visual.buttonBackground!=="rgba(0, 0, 0, 0)",portal.name+" button style "+label);
      assert.ok(visual.logoLoaded,portal.name+" logo failed "+label);
      assert.equal(visual.scrollWidth,viewport.width,portal.name+" horizontal overflow "+label);
      if(label==="desktop"||label==="mobile")
        await page.screenshot({path:"test-results/portal-screenshots/"+portal.name+"-"+label+".png",fullPage:true});
      results.push({portal:portal.name,viewport:label,cardWidth:Math.round(visual.cardWidth),centered:true,noOverflow:true});
      if(label==="desktop") {
        await page.locator("#username").fill("");
        assert.equal(await page.locator("#username").evaluate(element=>element.checkValidity()),false,"required username validation");
        const css=await page.request.get(base+"/css/style.css");
        assert.equal(css.status(),200);
        assert.match(css.headers()["content-type"],/text\/css/);
        assert.match(await css.text(),/\.access-card/);
        const js=await page.request.get(base+"/staff-login/login.js");
        assert.equal(js.status(),200);
        assert.match(js.headers()["content-type"],/javascript/);
        assert.match(await js.text(),/api\/auth/);
        const logo=await page.request.get(base+"/images/logo.png");
        assert.equal(logo.status(),200);
        assert.match(logo.headers()["content-type"],/image\/png/);
      }
      if(label==="desktop") {
        await page.locator("#show").click();
        assert.equal(await page.locator("#password").getAttribute("type"),"text");
        await page.locator("#show").click();
        assert.equal(await page.locator("#password").getAttribute("type"),"password");
        await page.locator("#username").fill("invalid.synthetic");
        await page.locator("#password").fill("Incorrect-Password-For-Test");
        if(portal.role==="doctor") await page.locator('input[name="role"][value="doctor"]').check();
        await page.locator("#submit").click();
        await page.locator("#message").waitFor();
        await page.waitForFunction(()=>!document.querySelector("#message").textContent.startsWith("Please wait"));
        assert.match(await page.locator("#message").innerText(),/sign-in failed|check your credentials/i);
        await page.locator("#username").fill(portal.username);
        await page.locator("#password").fill(portal.password);
        if(portal.role==="doctor") await page.locator('input[name="role"][value="doctor"]').check();
        await page.locator("#submit").click();
        if(portal.role!=="admin") {
          await page.getByText("Choose your password",{exact:true}).waitFor();
          await page.locator("#password").fill("Browser-Changed-"+portal.role+"-Password");
          await page.locator("#confirmPassword").fill("Browser-Changed-"+portal.role+"-Password");
          const changed=page.waitForResponse(response=>response.url().endsWith("/api/auth/change"));
          const reload=page.waitForResponse(response=>response.request().isNavigationRequest()&&response.url().endsWith(portal.path));
          await page.locator("#submit").click();
          assert.equal((await changed).status(),200,"first-login password change");
          await reload;
          await page.waitForLoadState("networkidle");
          await context.clearCookies();
          const relogin=await api.request.post(base+"/api/auth/"+portal.role,{headers:{Origin:base},data:{
            username:portal.username,password:"Browser-Changed-"+portal.role+"-Password"
          }});
          assert.equal(relogin.status(),200,"changed password permits fresh login");
          await page.goto(base+"/clinic/",{waitUntil:"networkidle"});
        }
        await page.waitForURL("**/clinic/");
        await page.waitForLoadState("networkidle");
        assert.equal(await page.locator("main").isVisible(),true);
        assert.equal(await page.locator(".top").evaluate(element=>getComputedStyle(element).backgroundColor),"rgb(18, 107, 103)","clinic workspace header CSS");
        assert.ok(await page.locator(".wrap").evaluate(element=>element.getBoundingClientRect().width>0),"clinic workspace content should be laid out");
      }
    }
    assert.deepEqual(networkErrors,[],portal.name+" HTTP errors");
    await page.close();
  }
  assert.deepEqual(errors,[]);
  await context.close();
  console.log(JSON.stringify({passed:results.length,portals:portals.map(x=>x.name),viewports:sizes.map(x=>x[0]),
    screenshots:"test-results/portal-screenshots",consoleErrors:errors,httpErrors:[]},null,2));
} finally {
  await browser.close();
}
