module.exports = {
  name: 'Batool Clinic',
  tagline: 'Your Health, Our Priority',

  doctor: {
    name: 'Dr. Mohammad Amanulla Rahatwilkar',
    shortName: 'Dr. M. A. Rahatwilkar',
    qualification: 'M.B.B.S.',
    designation: 'Family Physician & Surgeon',
    experienceYears: 10,
    regNo: '2020042955',
    about: 'Experienced Family Physician and Surgeon with over 10 years of clinical and surgical expertise. Dedicated to delivering compassionate, comprehensive medical care to individuals and families across Nagothane and Raigad district.',
    skills: [
      'Comprehensive Clinical Diagnosis & Adult Care',
      'Minor Surgical Interventions & Precision Suturing',
      'Diabetes & Hypertension Chronic Disease Management',
      'Emergency First Aid & Acute Trauma Stabilization',
      'Pediatric & Geriatric Family Healthcare',
      'Respiratory, Asthma & Infection Management'
    ]
  },

  contact: {
    phone: '+918779622311',
    phoneDisplay: '+91 87796 22311',
    email: 'batool.clinic26@gmail.com'
  },

  address: {
    landmark: 'Near Apla Bazaar, Beside Sangeeta Milk Dairy',
    society: 'Nitya Chandra Darshan Society',
    area: 'Gandhi Chowk',
    city: 'Nagothane',
    district: 'Raigad',
    state: 'Maharashtra',
    pincode: '402106',
    full: 'Near Apla Bazaar, Beside Sangeeta Milk Dairy, Nitya Chandra Darshan Society, Gandhi Chowk, Nagothane, Raigad, Maharashtra 402106'
  },

  mapCoordinates: {
    query: 'Batool Clinic, Gandhi Chowk, Nagothane, Maharashtra 402106',
    embedUrl: 'https://maps.google.com/maps?q=Gandhi+Chowk,+Nagothane,+Maharashtra+402106&t=&z=15&ie=UTF8&iwloc=&output=embed',
    directLink: 'https://www.google.com/maps/search/?api=1&query=Batool+Clinic+Gandhi+Chowk+Nagothane+Raigad+402106'
  },

  timezone: 'Asia/Kolkata',

  // 15-minute consultation slots (Mon-Sat: 18 morning + 18 evening = 36 slots/day; Sun: 18 evening slots)
  slotMinutes: 15,

  // OPD Sessions (Morning Mon-Sat only; Evening Mon-Sun open):
  sessions: [
    { id: 'morning', label: 'Morning OPD', start: '09:30', end: '14:00', weekdays: [1, 2, 3, 4, 5, 6] },
    { id: 'evening', label: 'Evening OPD', start: '16:30', end: '21:00', weekdays: [0, 1, 2, 3, 4, 5, 6] }
  ],

  lunchBreak: { start: '14:00', end: '16:30', label: 'Afternoon Break (Clinic Closed)' },

  // Open 7 days a week (Sunday Evening OPD only: 4:30 PM - 9:00 PM)
  closedWeekdays: [],

  maxAdvanceDays: 30,
  leadTimeMinutes: 30,
  holidays: [],

  specialties: [
    {
      id: 'general',
      title: 'General Checkup',
      subtitle: 'Complete health evaluation for a healthier tomorrow.',
      details: 'Routine full-body screening, vital sign assessment, preventive health counseling and early disease detection for patients of all ages.'
    },
    {
      id: 'suturing',
      title: 'Suturing & Minor Surgery',
      subtitle: 'Wound care and stitches with care and precision.',
      details: 'Expert wound cleaning, precision laceration suturing, dressing, abscess drainage, cyst removal and minor outpatient surgical procedures.'
    },
    {
      id: 'cold_fever',
      title: 'Cold, Cough & Fever',
      subtitle: 'Effective treatment for quick recovery.',
      details: 'Rapid diagnosis and targeted management for viral fevers, seasonal infections, tonsillitis, flu and respiratory symptoms.'
    },
    {
      id: 'diabetes',
      title: 'Diabetes Treatment',
      subtitle: 'Regular monitoring and proper management.',
      details: 'Blood sugar level optimization, HbA1c tracking, insulin & oral anti-diabetic prescription, dietary counseling, and diabetic complications prevention.'
    },
    {
      id: 'firstaid',
      title: 'First Aid & Emergency Care',
      subtitle: 'Immediate care for minor injuries and emergencies.',
      details: 'Acute trauma management, accidental injuries, cuts, burns, sprains, shock management and stabilization before hospital transfer if required.'
    },
    {
      id: 'hypertension',
      title: 'Hypertension Treatment',
      subtitle: 'Control today, protect tomorrow.',
      details: 'Comprehensive blood pressure monitoring, cardiovascular risk calculation, personalized antihypertensive treatment and lifestyle planning.'
    },
    {
      id: 'asthma',
      title: 'Asthma Treatment',
      subtitle: 'Better breathing, better living.',
      details: 'Nebulization, inhaler technique guidance, allergy identification, bronchodilator therapy and long-term symptom control.'
    },
    {
      id: 'skin',
      title: 'Skin Infection Treatment',
      subtitle: 'Healthy skin, confident you.',
      details: 'Diagnosis and clinical treatment for fungal infections, bacterial dermatoses, eczema, scabies, hives, boils and allergic skin rashes.'
    }
  ]
};

