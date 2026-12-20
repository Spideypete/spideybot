const toast = document.getElementById("toast");
const dialog = document.getElementById("infoDialog");
let toastTimer;
function notify(message){toast.textContent=message;toast.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove("show"),2800);}
function showInfo(title,text){document.getElementById("dialogTitle").textContent=title;document.getElementById("dialogText").textContent=text;dialog.showModal();}
const titles={overview:"Overview",circle:"My circle",map:"Live map",places:"Safe places",checkins:"Check-ins",settings:"Settings & privacy"};
function navigate(view){const name=titles[view]||"Overview";document.getElementById("crumb").textContent=name;document.getElementById("pageTitle").innerHTML=name+"<span class='wave'>.</span>";document.querySelectorAll(".nav-item[data-view]").forEach(item=>item.classList.toggle("active",item.dataset.view===view));if(window.innerWidth<=720)document.getElementById("sidebar").classList.remove("open");notify(name+" preview selected.");}
document.querySelectorAll("[data-view]").forEach(el=>el.addEventListener("click",()=>navigate(el.dataset.view)));
document.querySelectorAll("[data-view-link]").forEach(el=>el.addEventListener("click",()=>navigate(el.dataset.viewLink)));
document.getElementById("mobileMenu").addEventListener("click",()=>document.getElementById("sidebar").classList.toggle("open"));
document.getElementById("inviteButton").addEventListener("click",()=>showInfo("Invite your people","Circle invitations will be enabled when account creation and verified invite links are connected. No one can see your location unless you choose to share it."));
document.getElementById("addMember").addEventListener("click",()=>showInfo("Grow your circle","Invite a trusted adult or add a child account that you are authorised to manage. Adult members will always control their own location-sharing consent."));
document.getElementById("learnMore").addEventListener("click",()=>showInfo("Stay connected, your way.","Together uses clear, visible consent. Adults decide when to share and can stop at any time. Guardians manage child accounts with appropriate safeguards. Location sources and accuracy will be shown honestly."));
document.getElementById("checkinButton").addEventListener("click",()=>notify("Demo check-in only — sign-in is not connected yet."));
document.getElementById("closeDialog").addEventListener("click",()=>dialog.close());
document.getElementById("dialogOkay").addEventListener("click",()=>dialog.close());
