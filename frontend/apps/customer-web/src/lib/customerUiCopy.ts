export type CustomerUiLocale = "en" | "hi" | "kn" | "ta";

export function normalizeCustomerLocale(locale?: string | null): CustomerUiLocale {
  const short = (locale ?? "en").trim().toLowerCase().slice(0, 2);
  if (short === "hi" || short === "kn" || short === "ta") {
    return short;
  }
  return "en";
}

interface CopyBundle {
  allCategory: string;
  searchPlaceholder: string;
  foodFilter: string;
  dietaryPreference: string;
  veg: string;
  egg: string;
  jain: string;
  nonVeg: string;
  allergensAndSpice: string;
  glutenFree: string;
  dairyFree: string;
  nutFree: string;
  mildOnly: string;
  reset: string;
  resetFilters: string;
  noMatchingDishes: string;
  noMatchingDishesDesc: string;
  happyHourLiveNow: string;
  combosAndSpecialOffers: string;
  showingOffersTapAll: string;
  add: string;
  update: string;
  min: string;
  itemsWord: string;
  soldOut: string;
  upcoming: string;
  ended: string;
  unavailable: string;
  endingNow: string;
  viewOrder: string;
  inclKitchenBill: string;
  formatItemCount: (count: number) => string;
  formatEndsIn: (minutes: number, timeLabel: string) => string;
  formatEndsAt: (timeLabel: string) => string;
}

const COPY: Record<CustomerUiLocale, CopyBundle> = {
  en: {
    allCategory: "All",
    searchPlaceholder: "Search dishes, combos...",
    foodFilter: "Food filter",
    dietaryPreference: "Dietary Preference",
    veg: "Veg",
    egg: "Egg",
    jain: "Jain",
    nonVeg: "Non-Veg",
    allergensAndSpice: "Allergens & Spice",
    glutenFree: "Gluten-Free",
    dairyFree: "Dairy-Free",
    nutFree: "Nut-Free",
    mildOnly: "Mild Only",
    reset: "Reset",
    resetFilters: "Reset Filters",
    noMatchingDishes: "No matching dishes",
    noMatchingDishesDesc: "Try clearing your search text or switching back to all categories.",
    happyHourLiveNow: "Happy Hour Live Now",
    combosAndSpecialOffers: "Combos & Special Offers",
    showingOffersTapAll: "Showing offers (tap to show all)",
    add: "Add",
    update: "Update",
    min: "min",
    itemsWord: "Items",
    soldOut: "Sold Out",
    upcoming: "Upcoming",
    ended: "Ended",
    unavailable: "Unavailable",
    endingNow: "Ending now",
    viewOrder: "View Order",
    inclKitchenBill: "Incl. Kitchen Bill",
    formatItemCount: (count) => (count === 1 ? "1 item" : `${count} items`),
    formatEndsIn: (minutes, timeLabel) => `Ends in ${minutes}m (${timeLabel})`,
    formatEndsAt: (timeLabel) => `Ends ${timeLabel}`,
  },
  hi: {
    allCategory: "सभी",
    searchPlaceholder: "व्यंजन, कॉम्बो खोजें...",
    foodFilter: "फ़िल्टर",
    dietaryPreference: "आहार पसंद",
    veg: "शाकाहारी",
    egg: "अंडा",
    jain: "जैन",
    nonVeg: "मांसाहारी",
    allergensAndSpice: "एलर्जी और मसाला",
    glutenFree: "ग्लूटेन-मुक्त",
    dairyFree: "डेयरी-मुक्त",
    nutFree: "नट्स-मुक्त",
    mildOnly: "कम मसाला",
    reset: "रीसेट",
    resetFilters: "फ़िल्टर रीसेट करें",
    noMatchingDishes: "कोई मिलता व्यंजन नहीं मिला",
    noMatchingDishesDesc: "खोज टेक्स्ट हटाएं या सभी श्रेणियों पर वापस जाएं।",
    happyHourLiveNow: "हैप्पी आवर अभी लाइव है",
    combosAndSpecialOffers: "कॉम्बो और विशेष ऑफ़र",
    showingOffersTapAll: "केवल ऑफ़र दिख रहे हैं (सभी के लिए टैप करें)",
    add: "जोड़ें",
    update: "अपडेट",
    min: "मिनट",
    itemsWord: "आइटम",
    soldOut: "स्टॉक समाप्त",
    upcoming: "जल्द शुरू",
    ended: "समाप्त",
    unavailable: "अनुपलब्ध",
    endingNow: "अभी समाप्त हो रहा है",
    viewOrder: "ऑर्डर देखें",
    inclKitchenBill: "रसोई बिल सहित",
    formatItemCount: (count) => `${count} आइटम`,
    formatEndsIn: (minutes, timeLabel) => `${minutes} मिनट में समाप्त (${timeLabel})`,
    formatEndsAt: (timeLabel) => `${timeLabel} तक`,
  },
  kn: {
    allCategory: "ಎಲ್ಲಾ",
    searchPlaceholder: "ಖಾದ್ಯಗಳು, ಕಾಂಬೋ ಹುಡುಕಿ...",
    foodFilter: "ಫಿಲ್ಟರ್",
    dietaryPreference: "ಆಹಾರ ಆದ್ಯತೆ",
    veg: "ಸಸ್ಯಹಾರಿ",
    egg: "ಮೊಟ್ಟೆ",
    jain: "ಜೈನ್",
    nonVeg: "ಮಾಂಸಾಹಾರಿ",
    allergensAndSpice: "ಅಲರ್ಜಿ ಮತ್ತು ಖಾರ",
    glutenFree: "ಗ್ಲುಟನ್-ಮುಕ್ತ",
    dairyFree: "ಡೈರಿ-ಮುಕ್ತ",
    nutFree: "ನಟ್ಸ್-ಮುಕ್ತ",
    mildOnly: "ಕಡಿಮೆ ಖಾರ",
    reset: "ಮರುಹೊಂದಿಸಿ",
    resetFilters: "ಫಿಲ್ಟರ್ ಮರುಹೊಂದಿಸಿ",
    noMatchingDishes: "ಯಾವುದೇ ಖಾದ್ಯ ಕಂಡುಬಂದಿಲ್ಲ",
    noMatchingDishesDesc: "ಹುಡುಕಾಟವನ್ನು ತೆರವುಗೊಳಿಸಿ ಅಥವಾ ಎಲ್ಲಾ ವರ್ಗಗಳಿಗೆ ಹಿಂತಿರುಗಿ.",
    happyHourLiveNow: "ಹ್ಯಾಪಿ ಅವರ್ ಈಗ ಲೈವ್",
    combosAndSpecialOffers: "ಕಾಂಬೋ ಮತ್ತು ವಿಶೇಷ ಆಫರ್‌ಗಳು",
    showingOffersTapAll: "ಆಫರ್‌ಗಳು ಮಾತ್ರ (ಎಲ್ಲವನ್ನೂ ನೋಡಲು ಟ್ಯಾಪ್ ಮಾಡಿ)",
    add: "ಸೇರಿಸಿ",
    update: "ನವೀಕರಿಸಿ",
    min: "ನಿಮಿಷ",
    itemsWord: "ಐಟಂಗಳು",
    soldOut: "ಖಾಲಿಯಾಗಿದೆ",
    upcoming: "ಶೀಘ್ರದಲ್ಲೇ",
    ended: "ಮುಗಿದಿದೆ",
    unavailable: "ಲಭ್ಯವಿಲ್ಲ",
    endingNow: "ಈಗ ಮುಗಿಯುತ್ತಿದೆ",
    viewOrder: "ಆರ್ಡರ್ ನೋಡಿ",
    inclKitchenBill: "ಕಿಚನ್ ಬಿಲ್ ಸೇರಿಸಿ",
    formatItemCount: (count) => `${count} ಐಟಂ`,
    formatEndsIn: (minutes, timeLabel) => `${minutes} ನಿಮಿಷದಲ್ಲಿ ಮುಗಿಯುತ್ತದೆ (${timeLabel})`,
    formatEndsAt: (timeLabel) => `${timeLabel} ವರೆಗೆ`,
  },
  ta: {
    allCategory: "அனைத்தும்",
    searchPlaceholder: "உணவுகள், காம்போ தேடுங்கள்...",
    foodFilter: "வடிகட்டி",
    dietaryPreference: "உணவு விருப்பம்",
    veg: "சைவம்",
    egg: "முட்டை",
    jain: "ஜெயின்",
    nonVeg: "அசைவம்",
    allergensAndSpice: "ஒவ்வாமை & காரம்",
    glutenFree: "குளூட்டன் இல்லாத",
    dairyFree: "பால் இல்லாத",
    nutFree: "பருப்பு இல்லாத",
    mildOnly: "குறைந்த காரம்",
    reset: "மீட்டமை",
    resetFilters: "வடிகட்டிகளை மீட்டமை",
    noMatchingDishes: "பொருந்தும் உணவுகள் இல்லை",
    noMatchingDishesDesc: "தேடல் உரையை அழிக்கவும் அல்லது அனைத்து வகைகளுக்கும் திரும்பவும்.",
    happyHourLiveNow: "ஹேப்பி ஹவர் இப்போது நேரலை",
    combosAndSpecialOffers: "காம்போ & சிறப்பு சலுகைகள்",
    showingOffersTapAll: "சலுகைகள் மட்டும் (அனைத்தையும் பார்க்க தட்டவும்)",
    add: "சேர்",
    update: "புதுப்பி",
    min: "நிமி",
    itemsWord: "உருப்படிகள்",
    soldOut: "விற்றுத் தீர்ந்தது",
    upcoming: "விரைவில்",
    ended: "முடிந்தது",
    unavailable: "கிடைக்காது",
    endingNow: "இப்போது முடிகிறது",
    viewOrder: "ஆர்டரைப் பார்",
    inclKitchenBill: "சமையலறை பில் உட்பட",
    formatItemCount: (count) => `${count} உருப்படி`,
    formatEndsIn: (minutes, timeLabel) => `${minutes} நிமிடத்தில் முடியும் (${timeLabel})`,
    formatEndsAt: (timeLabel) => `${timeLabel} வரை`,
  },
};

export function getCustomerUiCopy(locale?: string | null): CopyBundle {
  return COPY[normalizeCustomerLocale(locale)];
}

const PROMO_REPLACEMENTS: Record<Exclude<CustomerUiLocale, "en">, Array<[RegExp, string]>> = {
  hi: [
    [/\bEvening Happy Hour\b/gi, "शाम हैप्पी आवर"],
    [/\bHappy Hour\b/gi, "हैप्पी आवर"],
    [/\bBreakfast Menu\b/gi, "नाश्ता मेनू"],
    [/\bstarts\b/gi, "शुरू"],
    [/\bEnds\b/gi, "समाप्त"],
    [/\bEnded\b/gi, "समाप्त"],
    [/\bUpcoming\b/gi, "जल्द शुरू"],
    [/\bCombo\b/gi, "कॉम्बो"],
    [/\bSave\b/gi, "बचत"],
    [/\bOff\b/gi, "छूट"],
  ],
  kn: [
    [/\bEvening Happy Hour\b/gi, "ಸಂಜೆ ಹ್ಯಾಪಿ ಅವರ್"],
    [/\bHappy Hour\b/gi, "ಹ್ಯಾಪಿ ಅವರ್"],
    [/\bBreakfast Menu\b/gi, "ತಿಂಡಿ ಮೆನು"],
    [/\bstarts\b/gi, "ಪ್ರಾರಂಭ"],
    [/\bEnds\b/gi, "ಮುಗಿಯುತ್ತದೆ"],
    [/\bEnded\b/gi, "ಮುಗಿದಿದೆ"],
    [/\bUpcoming\b/gi, "ಶೀಘ್ರದಲ್ಲೇ"],
    [/\bCombo\b/gi, "ಕಾಂಬೋ"],
    [/\bSave\b/gi, "ಉಳಿಸಿ"],
    [/\bOff\b/gi, "ರಿಯಾಯಿತಿ"],
  ],
  ta: [
    [/\bEvening Happy Hour\b/gi, "மாலை ஹேப்பி ஹவர்"],
    [/\bHappy Hour\b/gi, "ஹேப்பி ஹவர்"],
    [/\bBreakfast Menu\b/gi, "காலை உணவு மெனு"],
    [/\bstarts\b/gi, "தொடக்கம்"],
    [/\bEnds\b/gi, "முடிகிறது"],
    [/\bEnded\b/gi, "முடிந்தது"],
    [/\bUpcoming\b/gi, "விரைவில்"],
    [/\bCombo\b/gi, "காம்போ"],
    [/\bSave\b/gi, "சேமிப்பு"],
    [/\bOff\b/gi, "தள்ளுபடி"],
  ],
};

export function localizePromoLabel(
  label: string | null | undefined,
  locale?: string | null,
): string {
  if (!label) return "";
  const normalized = normalizeCustomerLocale(locale);
  if (normalized === "en") return label;
  let result = label;
  for (const [pattern, replacement] of PROMO_REPLACEMENTS[normalized]) {
    result = result.replace(pattern, replacement);
  }
  return result;
}
