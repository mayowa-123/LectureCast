/* ============================================================
   LectureCast — universities.js
   Complete list of all NUC-accredited Nigerian universities
   with faculties and departments for each
   ============================================================ */

// Common faculties and their departments used across universities
var COMMON_FACULTIES = {
  'Faculty of Engineering': [
    'Civil Engineering',
    'Electrical & Electronics Engineering',
    'Mechanical Engineering',
    'Chemical Engineering',
    'Computer Engineering',
    'Agricultural Engineering',
    'Petroleum Engineering',
    'Biomedical Engineering',
    'Systems Engineering',
    'Materials & Metallurgical Engineering',
  ],
  'Faculty of Science': [
    'Mathematics',
    'Physics',
    'Chemistry',
    'Biology',
    'Computer Science',
    'Statistics',
    'Biochemistry',
    'Microbiology',
    'Geology',
    'Zoology',
    'Botany',
  ],
  'Faculty of Arts': [
    'English Language',
    'History & International Studies',
    'Linguistics',
    'Philosophy',
    'Religious Studies',
    'Theatre & Performing Arts',
    'French',
    'Arabic',
    'Fine & Applied Arts',
  ],
  'Faculty of Social Sciences': [
    'Economics',
    'Political Science',
    'Sociology',
    'Mass Communication',
    'Psychology',
    'Geography',
    'Public Administration',
    'International Relations',
    'Criminology & Security Studies',
  ],
  'Faculty of Law': [
    'Private & Property Law',
    'Public Law',
    'International Law',
    'Commercial Law',
    'Criminal Law',
    'Constitutional Law',
  ],
  'Faculty of Medicine': [
    'Medicine & Surgery',
    'Anatomy',
    'Physiology',
    'Pharmacology',
    'Pathology',
    'Community Medicine',
    'Paediatrics',
    'Obstetrics & Gynaecology',
  ],
  'Faculty of Pharmacy': [
    'Pharmaceutical Chemistry',
    'Pharmacognosy',
    'Clinical Pharmacy',
    'Pharmaceutics',
    'Pharmacology & Toxicology',
  ],
  'Faculty of Agriculture': [
    'Crop Science',
    'Animal Science',
    'Soil Science',
    'Agricultural Economics',
    'Food Science & Technology',
    'Fisheries & Aquaculture',
    'Forestry & Wildlife',
  ],
  'Faculty of Education': [
    'Educational Administration',
    'Curriculum Studies',
    'Guidance & Counselling',
    'Science Education',
    'Arts Education',
    'Social Science Education',
    'Physical & Health Education',
    'Early Childhood Education',
  ],
  'Faculty of Management Sciences': [
    'Accounting',
    'Business Administration',
    'Finance',
    'Marketing',
    'Human Resource Management',
    'Entrepreneurship',
    'Banking & Finance',
  ],
  'Faculty of Environmental Sciences': [
    'Architecture',
    'Urban & Regional Planning',
    'Estate Management',
    'Quantity Surveying',
    'Building',
    'Environmental Management',
  ],
  'Faculty of Veterinary Medicine': [
    'Veterinary Anatomy',
    'Veterinary Medicine',
    'Veterinary Surgery',
    'Veterinary Public Health',
    'Animal Production',
  ],
  'Faculty of Technology': [
    'Computer Science',
    'Information Technology',
    'Electrical Technology',
    'Mechanical Technology',
    'Building Technology',
  ],
  'School of Postgraduate Studies': [
    'Masters Programmes',
    'PhD Programmes',
    'Postgraduate Diploma',
  ],
  'Faculty of Basic Medical Sciences': [
    'Anatomy',
    'Physiology',
    'Biochemistry',
    'Pharmacology',
  ],
  'Faculty of Dentistry': [
    'Oral & Maxillofacial Surgery',
    'Conservative Dentistry',
    'Oral Pathology',
    'Paediatric Dentistry',
  ],
  'Faculty of Nursing Sciences': [
    'Adult Nursing',
    'Mental Health Nursing',
    'Paediatric Nursing',
    'Community Health Nursing',
  ],
  'Faculty of Computing': [
    'Computer Science',
    'Data Science',
    'Software Engineering',
    'Information Systems',
    'Cyber Security',
    'Information and Communication Technology',
  ],
};

// Helper to pick relevant faculties for a university
function getFaculties(keys) {
  var result = {};
  keys.forEach(function(k) {
    if (COMMON_FACULTIES[k]) result[k] = COMMON_FACULTIES[k];
  });
  return result;
}

var STANDARD = [
  'Faculty of Engineering',
  'Faculty of Science',
  'Faculty of Arts',
  'Faculty of Social Sciences',
  'Faculty of Law',
  'Faculty of Computing',
  'Faculty of Education',
  'Faculty of Management Sciences',
  'Faculty of Environmental Sciences',
];

var WITH_MED = STANDARD.concat([
  'Faculty of Medicine',
  'Faculty of Pharmacy',
  'Faculty of Basic Medical Sciences',
  'Faculty of Nursing Sciences',
]);

var WITH_AGRIC = STANDARD.concat([
  'Faculty of Agriculture',
  'Faculty of Veterinary Medicine',
]);

var FULL = WITH_MED.concat([
  'Faculty of Agriculture',
  'Faculty of Veterinary Medicine',
]);

// ── THE COMPLETE LIST ─────────────────────────────────────────
window.NIGERIA_UNIVERSITIES = {

  // ══ FEDERAL UNIVERSITIES ═════════════════════════════════════
  'Abubakar Tafawa Balewa University, Bauchi':           { faculties: getFaculties(WITH_AGRIC) },
  'Ahmadu Bello University, Zaria':                      { faculties: getFaculties(FULL) },
  'Bayero University, Kano':                             { faculties: getFaculties(FULL) },
  'Federal University Gashua, Yobe':                     { faculties: getFaculties(STANDARD) },
  'Federal University of Petroleum Resources, Effurun':  { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences']) },
  'Federal University of Technology, Akure':             { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Agriculture','Faculty of Environmental Sciences','Faculty of Management Sciences']) },
  'Federal University of Technology, Minna':             { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Agriculture','Faculty of Environmental Sciences','Faculty of Management Sciences']) },
  'Federal University of Technology, Owerri':            { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Agriculture','Faculty of Environmental Sciences','Faculty of Management Sciences']) },
  'Federal University, Dutse, Jigawa State':             { faculties: getFaculties(STANDARD) },
  'Federal University, Dutsin-Ma, Katsina':              { faculties: getFaculties(STANDARD) },
  'Federal University, Kashere, Gombe State':            { faculties: getFaculties(STANDARD) },
  'Federal University, Lafia, Nasarawa State':           { faculties: getFaculties(STANDARD) },
  'Federal University, Lokoja, Kogi State':              { faculties: getFaculties(STANDARD) },
  'Alex Ekwueme University, Ndufu-Alike, Ebonyi':        { faculties: getFaculties(WITH_MED) },
  'Federal University, Otuoke, Bayelsa':                 { faculties: getFaculties(STANDARD) },
  'Federal University, Oye-Ekiti, Ekiti State':          { faculties: getFaculties(STANDARD) },
  'Federal University, Wukari, Taraba State':            { faculties: getFaculties(STANDARD) },
  'Federal University, Birnin Kebbi':                    { faculties: getFaculties(STANDARD) },
  'Federal University, Gusau, Zamfara':                  { faculties: getFaculties(STANDARD) },
  'Michael Okpara University of Agriculture, Umudike':   { faculties: getFaculties(['Faculty of Agriculture','Faculty of Engineering','Faculty of Science','Faculty of Veterinary Medicine','Faculty of Management Sciences','Faculty of Education']) },
  'Modibbo Adama University, Yola':                      { faculties: getFaculties(STANDARD) },
  'National Open University of Nigeria, Abuja':          { faculties: getFaculties(STANDARD) },
  'Nigeria Police Academy, Wudil':                       { faculties: getFaculties(['Faculty of Science','Faculty of Social Sciences','Faculty of Management Sciences']) },
  'Nigerian Defence Academy, Kaduna':                    { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Social Sciences','Faculty of Arts','Faculty of Management Sciences']) },
  'Nnamdi Azikiwe University, Awka':                     { faculties: getFaculties(FULL) },
  'Obafemi Awolowo University, Ile-Ife':                 { faculties: getFaculties(FULL) },
  'University of Abuja':                                 { faculties: getFaculties(WITH_MED) },
  'Federal University of Agriculture, Abeokuta':         { faculties: getFaculties(['Faculty of Agriculture','Faculty of Engineering','Faculty of Science','Faculty of Veterinary Medicine','Faculty of Management Sciences','Faculty of Education','Faculty of Environmental Sciences']) },
  'Joseph Sarwuan Tarka University, Makurdi':            { faculties: getFaculties(WITH_AGRIC) },
  'University of Benin':                                 { faculties: getFaculties(FULL) },
  'University of Calabar':                               { faculties: getFaculties(FULL) },
  'University of Ibadan':                                { faculties: getFaculties(FULL) },
  'University of Ilorin':                                { faculties: getFaculties(FULL) },
  'University of Jos':                                   { faculties: getFaculties(FULL) },
  'University of Lagos':                                 { faculties: getFaculties(FULL) },
  'University of Maiduguri':                             { faculties: getFaculties(FULL) },
  'University of Nigeria, Nsukka':                       { faculties: getFaculties(FULL) },
  'University of Port-Harcourt':                         { faculties: getFaculties(FULL) },
  'University of Uyo':                                   { faculties: getFaculties(FULL) },
  'Usmanu Danfodiyo University, Sokoto':                 { faculties: getFaculties(FULL) },
  'Nigerian Maritime University, Delta State':           { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences']) },
  'Air Force Institute of Technology, Kaduna':           { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology']) },
  'Nigerian Army University, Biu':                       { faculties: getFaculties(STANDARD) },
  'Federal University of Health Sciences, Otukpo':       { faculties: getFaculties(['Faculty of Medicine','Faculty of Pharmacy','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Dentistry']) },
  'Federal University of Agriculture, Zuru, Kebbi':      { faculties: getFaculties(['Faculty of Agriculture','Faculty of Engineering','Faculty of Science']) },
  'Federal University of Technology, Babura, Jigawa':    { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology']) },
  'Federal University of Technology, Ikot Abasi':        { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Environmental Sciences']) },
  'Federal University of Health Sciences, Azare':        { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Federal University of Health Sciences, Ila Orangun':  { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'David Nweze Umahi Federal University of Medical Sciences, Uburu': { faculties: getFaculties(['Faculty of Medicine','Faculty of Dentistry','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Admiralty University, Delta State':                   { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences']) },
  'Federal University of Transportation, Daura':         { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Management Sciences']) },
  'National University of Science and Technology, Abuja':{ faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'Alvan Ikoku Federal University of Education, Owerri': { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences','Faculty of Management Sciences']) },
  'Adeyemi University of Education, Ondo':               { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences']) },

  // ══ STATE UNIVERSITIES ════════════════════════════════════════
  'Abia State University, Uturu':                        { faculties: getFaculties(FULL) },
  'Adamawa State University, Mubi':                      { faculties: getFaculties(STANDARD) },
  'Adekunle Ajasin University, Akungba':                 { faculties: getFaculties(WITH_MED) },
  'Akwa Ibom State University, Ikot Akpaden':            { faculties: getFaculties(WITH_MED) },
  'Ambrose Alli University, Ekpoma':                     { faculties: getFaculties(FULL) },
  'Chukwuemeka Odumegwu Ojukwu University, Uli':         { faculties: getFaculties(FULL) },
  'Bauchi State University, Gadau':                      { faculties: getFaculties(STANDARD) },
  'Benue State University, Makurdi':                     { faculties: getFaculties(WITH_MED) },
  'Yobe State University, Damaturu':                     { faculties: getFaculties(STANDARD) },
  'Cross River State University of Technology, Calabar': { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences']) },
  'Delta State University, Abraka':                      { faculties: getFaculties(FULL) },
  'Ebonyi State University, Abakaliki':                  { faculties: getFaculties(WITH_MED) },
  'Ekiti State University':                              { faculties: getFaculties(WITH_MED) },
  'Enugu State University of Science and Technology':    { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences','Faculty of Applied Natural Sciences']) },
  'Gombe State University':                              { faculties: getFaculties(STANDARD) },
  'Ibrahim Badamasi Babangida University, Lapai':        { faculties: getFaculties(STANDARD) },
  'Ignatius Ajuru University of Education':              { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences']) },
  'Imo State University, Owerri':                        { faculties: getFaculties(FULL) },
  'Sule Lamido University, Kafin Hausa, Jigawa':         { faculties: getFaculties(STANDARD) },
  'Kaduna State University':                             { faculties: getFaculties(WITH_MED) },
  'Kano University of Science & Technology, Wudil':      { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Agriculture']) },
  'Kebbi State University of Science and Technology':    { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Agriculture','Faculty of Management Sciences']) },
  'Prince Abubakar Audu University, Anyigba':            { faculties: getFaculties(WITH_MED) },
  'Kwara State University, Ilorin':                      { faculties: getFaculties(WITH_MED) },
  'Ladoke Akintola University of Technology, Ogbomoso':  { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Environmental Sciences']) },
  'Ondo State University of Science and Technology':     { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences']) },
  'Rivers State University':                             { faculties: getFaculties(WITH_MED) },
  'Olabisi Onabanjo University, Ago Iwoye':              { faculties: getFaculties(FULL) },
  'Lagos State University, Ojo':                         { faculties: getFaculties(WITH_MED) },
  'Niger Delta University, Yenagoa':                     { faculties: getFaculties(WITH_MED) },
  'Nasarawa State University, Keffi':                    { faculties: getFaculties(STANDARD) },
  'Plateau State University, Bokkos':                    { faculties: getFaculties(STANDARD) },
  'Tai Solarin University of Education, Ijebu Ode':      { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences','Faculty of Management Sciences']) },
  'Umaru Musa Yar\'Adua University, Katsina':            { faculties: getFaculties(WITH_MED) },
  'Osun State University, Osogbo':                       { faculties: getFaculties(WITH_MED) },
  'Taraba State University, Jalingo':                    { faculties: getFaculties(STANDARD) },
  'Sokoto State University':                             { faculties: getFaculties(STANDARD) },
  'Yusuf Maitama Sule University, Kano':                 { faculties: getFaculties(STANDARD) },
  'First Technical University, Ibadan':                  { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences']) },
  'Ondo State University of Medical Sciences':           { faculties: getFaculties(['Faculty of Medicine','Faculty of Dentistry','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Edo State University, Uzairue':                       { faculties: getFaculties(WITH_MED) },
  'Kingsley Ozumba Mbadiwe University, Ogboko':          { faculties: getFaculties(STANDARD) },
  'University of Africa, Toru-Orua, Bayelsa':            { faculties: getFaculties(STANDARD) },
  'Borno State University, Maiduguri':                   { faculties: getFaculties(STANDARD) },
  'Moshood Abiola University of Science and Technology': { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Agriculture','Faculty of Management Sciences']) },
  'Gombe State University of Science and Technology':    { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'Zamfara State University':                            { faculties: getFaculties(STANDARD) },
  'Bayelsa Medical University':                          { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy','Faculty of Dentistry']) },
  'University of Agriculture and Environmental Sciences, Umuagwo': { faculties: getFaculties(['Faculty of Agriculture','Faculty of Engineering','Faculty of Science','Faculty of Veterinary Medicine','Faculty of Environmental Sciences']) },
  'Confluence University of Science and Technology, Osara': { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'University of Delta, Agbor':                          { faculties: getFaculties(STANDARD) },
  'Delta University of Science and Technology, Ozoro':   { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'Dennis Osadebe University, Asaba':                    { faculties: getFaculties(STANDARD) },
  'Bamidele Olumilua University of Science and Technology, Ikere': { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'Lagos State University of Education, Ijanikin':       { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences']) },
  'Lagos State University of Science and Technology, Ikorodu': { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences']) },
  'Shehu Shagari University of Education, Sokoto':       { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences']) },
  'State University of Medical and Applied Sciences, Enugu': { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'University of Ilesa, Osun State':                     { faculties: getFaculties(STANDARD) },
  'Emanuel Alayande University of Education, Oyo':       { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences','Faculty of Management Sciences']) },
  'Sa\'adatu Rimi University of Education, Kano':        { faculties: getFaculties(['Faculty of Education','Faculty of Arts','Faculty of Science','Faculty of Social Sciences']) },
  'Kogi State University, Kabba':                        { faculties: getFaculties(STANDARD) },
  'AbdulKadir Kure University, Minna':                   { faculties: getFaculties(STANDARD) },

  // ══ PRIVATE UNIVERSITIES ══════════════════════════════════════
  'Achievers University, Owo':                           { faculties: getFaculties(STANDARD) },
  'Adeleke University, Ede':                             { faculties: getFaculties(STANDARD) },
  'Afe Babalola University, Ado-Ekiti':                  { faculties: getFaculties(WITH_MED) },
  'Ajayi Crowther University, Ibadan':                   { faculties: getFaculties(STANDARD) },
  'Al-Hikmah University, Ilorin':                        { faculties: getFaculties(STANDARD) },
  'Al-Qalam University, Katsina':                        { faculties: getFaculties(STANDARD) },
  'American University of Nigeria, Yola':                { faculties: getFaculties(['Faculty of Arts','Faculty of Management Sciences','Faculty of Science','Faculty of Social Sciences','Faculty of Engineering','Faculty of Law']) },
  'Augustine University':                                { faculties: getFaculties(STANDARD) },
  'Babcock University, Ilishan-Remo':                    { faculties: getFaculties(WITH_MED) },
  'Baze University, Abuja':                              { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Law','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Medicine','Faculty of Basic Medical Sciences']) },
  'Bells University of Technology, Otta':                { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Environmental Sciences']) },
  'Benson Idahosa University, Benin City':               { faculties: getFaculties(STANDARD) },
  'Bingham University, New Karu':                        { faculties: getFaculties(WITH_MED) },
  'Bowen University, Iwo':                               { faculties: getFaculties(WITH_MED) },
  'Caleb University, Lagos':                             { faculties: getFaculties(STANDARD) },
  'Caritas University, Enugu':                           { faculties: getFaculties(STANDARD) },
  'Chrisland University':                                { faculties: getFaculties(STANDARD) },
  'Covenant University, Ota':                            { faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Law','Faculty of Environmental Sciences']) },
  'Crawford University, Igbesa':                         { faculties: getFaculties(STANDARD) },
  'Crescent University':                                 { faculties: getFaculties(STANDARD) },
  'Edwin Clark University, Kaigbodo':                    { faculties: getFaculties(STANDARD) },
  'Elizade University, Ilara-Mokin':                     { faculties: getFaculties(STANDARD) },
  'Evangel University, Akaeze':                          { faculties: getFaculties(STANDARD) },
  'Fountain University, Oshogbo':                        { faculties: getFaculties(STANDARD) },
  'Godfrey Okoye University, Enugu':                     { faculties: getFaculties(WITH_MED) },
  'Gregory University, Uturu':                           { faculties: getFaculties(STANDARD) },
  'Hallmark University, Ijebi Itele, Ogun':              { faculties: getFaculties(STANDARD) },
  'Hezekiah University, Umudi':                          { faculties: getFaculties(STANDARD) },
  'Igbinedion University, Okada':                        { faculties: getFaculties(WITH_MED) },
  'Joseph Ayo Babalola University, Ikeji-Arakeji':       { faculties: getFaculties(WITH_MED) },
  'Kings University, Ode Omu':                           { faculties: getFaculties(STANDARD) },
  'Kwararafa University, Wukari':                        { faculties: getFaculties(STANDARD) },
  'Landmark University, Omu-Aran':                       { faculties: getFaculties(['Faculty of Agriculture','Faculty of Engineering','Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Law']) },
  'Lead City University, Ibadan':                        { faculties: getFaculties(WITH_MED) },
  'Madonna University, Okija':                           { faculties: getFaculties(WITH_MED) },
  'McPherson University, Seriki Sotayo':                 { faculties: getFaculties(STANDARD) },
  'Michael & Cecilia Ibru University':                   { faculties: getFaculties(STANDARD) },
  'Mountain Top University':                             { faculties: getFaculties(STANDARD) },
  'Nile University of Nigeria, Abuja':                   { faculties: getFaculties(WITH_MED) },
  'Novena University, Ogume':                            { faculties: getFaculties(STANDARD) },
  'Obong University, Obong Ntak':                        { faculties: getFaculties(STANDARD) },
  'Oduduwa University, Ipetumodu, Osun':                 { faculties: getFaculties(STANDARD) },
  'Pan-Atlantic University, Lagos':                      { faculties: getFaculties(['Faculty of Management Sciences','Faculty of Law','Faculty of Social Sciences','Faculty of Arts','Faculty of Science']) },
  'Paul University, Awka':                               { faculties: getFaculties(STANDARD) },
  'Redeemer\'s University, Ede':                         { faculties: getFaculties(WITH_MED) },
  'Renaissance University, Enugu':                       { faculties: getFaculties(STANDARD) },
  'Rhema University, Obeama-Asa, Rivers':                { faculties: getFaculties(STANDARD) },
  'Ritman University, Ikot Ekpene':                      { faculties: getFaculties(STANDARD) },
  'Salem University, Lokoja':                            { faculties: getFaculties(STANDARD) },
  'Glorious Vision University, Ogwa, Edo':               { faculties: getFaculties(STANDARD) },
  'Southwestern University, Oku Owa':                    { faculties: getFaculties(STANDARD) },
  'Summit University, Offa':                             { faculties: getFaculties(STANDARD) },
  'Tansian University, Umunya':                          { faculties: getFaculties(STANDARD) },
  'University of Mkar':                                  { faculties: getFaculties(STANDARD) },
  'Veritas University, Abuja':                           { faculties: getFaculties(STANDARD) },
  'Wellspring University, Evbuobanosa, Edo':             { faculties: getFaculties(STANDARD) },
  'Wesley University, Ondo':                             { faculties: getFaculties(STANDARD) },
  'Western Delta University, Oghara':                    { faculties: getFaculties(STANDARD) },
  'Christopher University, Mowe':                        { faculties: getFaculties(STANDARD) },
  'Kola Daisi University, Ibadan':                       { faculties: getFaculties(STANDARD) },
  'Anchor University, Ayobo, Lagos':                     { faculties: getFaculties(STANDARD) },
  'Dominican University, Ibadan':                        { faculties: getFaculties(STANDARD) },
  'Legacy University, Okija':                            { faculties: getFaculties(STANDARD) },
  'Arthur Jarvis University, Cross River':               { faculties: getFaculties(STANDARD) },
  'Ojaja University, Kwara':                             { faculties: getFaculties(STANDARD) },
  'Coal City University, Enugu':                         { faculties: getFaculties(STANDARD) },
  'Clifford University, Owerrinta, Abia':                { faculties: getFaculties(STANDARD) },
  'Spiritan University, Nneochi, Abia':                  { faculties: getFaculties(STANDARD) },
  'Precious Cornerstone University, Oyo':                { faculties: getFaculties(STANDARD) },
  'PAMO University of Medical Sciences, Port Harcourt':  { faculties: getFaculties(['Faculty of Medicine','Faculty of Dentistry','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Atiba University, Oyo':                               { faculties: getFaculties(STANDARD) },
  'Eko University of Medical and Health Sciences, Lagos':{ faculties: getFaculties(['Faculty of Medicine','Faculty of Dentistry','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Skyline University, Kano':                            { faculties: getFaculties(STANDARD) },
  'Greenfield University, Kaduna':                       { faculties: getFaculties(STANDARD) },
  'Dominion University, Ibadan':                         { faculties: getFaculties(STANDARD) },
  'Trinity University, Ogun':                            { faculties: getFaculties(STANDARD) },
  'Westland University, Iwo, Osun':                      { faculties: getFaculties(STANDARD) },
  'Topfaith University, Akwa Ibom':                      { faculties: getFaculties(STANDARD) },
  'Thomas Adewumi University, Kwara':                    { faculties: getFaculties(STANDARD) },
  'Maranathan University, Imo':                          { faculties: getFaculties(STANDARD) },
  'Ave Maria University, Nasarawa':                      { faculties: getFaculties(STANDARD) },
  'Al-Istiqama University, Kano':                        { faculties: getFaculties(STANDARD) },
  'Mudiame University, Irrua, Edo':                      { faculties: getFaculties(WITH_MED) },
  'Havilla University, Cross River':                     { faculties: getFaculties(STANDARD) },
  'Claretian University, Imo':                           { faculties: getFaculties(STANDARD) },
  'NOK University, Kaduna':                              { faculties: getFaculties(STANDARD) },
  'Karl-Kumm University, Plateau':                       { faculties: getFaculties(STANDARD) },
  'James Hope University, Lagos':                        { faculties: getFaculties(['Faculty of Management Sciences','Faculty of Law','Faculty of Social Sciences','Faculty of Arts','Faculty of Science']) },
  'Maryam Abacha American University of Nigeria, Kano':  { faculties: getFaculties(STANDARD) },
  'Capital City University, Kano':                       { faculties: getFaculties(STANDARD) },
  'Ahman Pategi University, Kwara':                      { faculties: getFaculties(STANDARD) },
  'University of Offa, Kwara':                           { faculties: getFaculties(STANDARD) },
  'Mewar International University, Nasarawa':            { faculties: getFaculties(STANDARD) },
  'Edusoko University, Niger':                           { faculties: getFaculties(STANDARD) },
  'Philomath University, Abuja':                         { faculties: getFaculties(STANDARD) },
  'Khadija University, Jigawa':                          { faculties: getFaculties(STANDARD) },
  'Anan University, Plateau':                            { faculties: getFaculties(STANDARD) },
  'North Eastern University, Gombe':                     { faculties: getFaculties(STANDARD) },
  'Al-Ansar University, Borno':                          { faculties: getFaculties(STANDARD) },
  'Margaret Lawrence University, Delta':                 { faculties: getFaculties(STANDARD) },
  'Khalifa Isiyaku Rabiu University, Kano':              { faculties: getFaculties(STANDARD) },
  'Sports University, Delta':                            { faculties: getFaculties(['Faculty of Sports Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Education','Faculty of Science']) },
  'Baba Ahmed University, Kano':                         { faculties: getFaculties(STANDARD) },
  'Nigerian British University, Abia':                   { faculties: getFaculties(STANDARD) },
  'Peter University, Anambra':                           { faculties: getFaculties(STANDARD) },
  'Newgate University, Niger':                           { faculties: getFaculties(STANDARD) },
  'European University of Nigeria, Abuja':               { faculties: getFaculties(STANDARD) },
  'NorthWest University, Sokoto':                        { faculties: getFaculties(STANDARD) },
  'Rayhaan University, Kebbi':                           { faculties: getFaculties(STANDARD) },
  'Sam Maris University, Ondo':                          { faculties: getFaculties(STANDARD) },
  'Aletheia University, Ogun':                           { faculties: getFaculties(STANDARD) },
  'Lux Mundi University, Abia':                          { faculties: getFaculties(STANDARD) },
  'Maduka University, Enugu':                            { faculties: getFaculties(WITH_MED) },
  'PeaceLand University, Enugu':                         { faculties: getFaculties(STANDARD) },
  'Amadeus University, Abia':                            { faculties: getFaculties(STANDARD) },
  'Vision University, Ogun':                             { faculties: getFaculties(STANDARD) },
  'Azman University, Kano':                              { faculties: getFaculties(STANDARD) },
  'Huda University, Zamfara':                            { faculties: getFaculties(STANDARD) },
  'Franco British International University, Kaduna':     { faculties: getFaculties(STANDARD) },
  'Canadian University of Nigeria, Abuja':               { faculties: getFaculties(STANDARD) },
  'Gerar University of Medical Science, Ogun':           { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'British Canadian University, Cross River':            { faculties: getFaculties(STANDARD) },
  'Hensard University, Bayelsa':                         { faculties: getFaculties(STANDARD) },
  'Amaj University, Abuja':                              { faculties: getFaculties(STANDARD) },
  'Phoenix University, Nasarawa':                        { faculties: getFaculties(STANDARD) },
  'Wigwe University, Rivers':                            { faculties: getFaculties(STANDARD) },
  'Hillside University of Science and Technology, Ekiti':{ faculties: getFaculties(['Faculty of Engineering','Faculty of Science','Faculty of Technology','Faculty of Management Sciences']) },
  'University on the Niger, Anambra':                    { faculties: getFaculties(STANDARD) },
  'Venite University, Ekiti':                            { faculties: getFaculties(STANDARD) },
  'Shanahan University, Anambra':                        { faculties: getFaculties(STANDARD) },
  'The Duke Medical University, Cross River':            { faculties: getFaculties(['Faculty of Medicine','Faculty of Dentistry','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Mercy Medical University, Ogun':                      { faculties: getFaculties(['Faculty of Medicine','Faculty of Basic Medical Sciences','Faculty of Nursing Sciences','Faculty of Pharmacy']) },
  'Cosmopolitan University, Abuja':                      { faculties: getFaculties(STANDARD) },
  'Miva Open University, Abuja':                         { faculties: getFaculties(['Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Technology','Faculty of Education']) },
  'Iconic Open University, Sokoto':                      { faculties: getFaculties(['Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Technology','Faculty of Education']) },
  'West Midlands Open University, Ibadan':               { faculties: getFaculties(['Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Technology','Faculty of Education']) },
  'Al-Muhibbah Open University, Abuja':                  { faculties: getFaculties(['Faculty of Science','Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Technology','Faculty of Education']) },
  'El-Amin University, Niger':                           { faculties: getFaculties(STANDARD) },
  'Jewel University, Gombe':                             { faculties: getFaculties(STANDARD) },
  'Prime University, Abuja':                             { faculties: getFaculties(STANDARD) },
  'Nigerian University of Technology and Management, Lagos': { faculties: getFaculties(['Faculty of Engineering','Faculty of Technology','Faculty of Management Sciences','Faculty of Science','Faculty of Environmental Sciences']) },
  'Al-Bayan University, Kogi':                           { faculties: getFaculties(STANDARD) },
  'Lighthouse University, Edo':                          { faculties: getFaculties(STANDARD) },
  'African University of Economics, Abuja':              { faculties: getFaculties(['Faculty of Management Sciences','Faculty of Social Sciences','Faculty of Arts','Faculty of Law']) },
};

// ── Populate functions used in signup and create room forms ───

var LC_OTHER = '__other__';

// Adds a "type it yourself" box next to a dropdown. The typed text becomes
// the dropdown's value, so the rest of the app reads it exactly like a
// normal choice (select.value) and needs no other changes.
function lcAttachCustom(selectEl, placeholder) {
  if (selectEl._lcBox) {
    selectEl._lcInput.placeholder = placeholder;
    return;
  }
  var box = document.createElement('div');
  box.style.cssText = 'display:none;margin-top:8px;';
  var input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 80;
  input.autocomplete = 'off';
  input.className = selectEl.className;
  input.style.width = '100%';
  input.placeholder = placeholder;
  var back = document.createElement('button');
  back.type = 'button';
  back.textContent = '← Choose from the list instead';
  back.style.cssText = 'background:none;border:0;padding:8px 0 0;color:#0a6aa8;font-size:.85rem;cursor:pointer;';
  box.appendChild(input);
  box.appendChild(back);
  selectEl.parentNode.insertBefore(box, selectEl.nextSibling);
  selectEl._lcBox = box;
  selectEl._lcInput = input;

  function removeCustomOption() {
    var o = selectEl.querySelector('option[data-custom]');
    if (o && o.parentNode) o.parentNode.removeChild(o);
  }
  function fire() { selectEl.dispatchEvent(new Event('change', { bubbles: true })); }

  selectEl._lcEnter = function() {
    selectEl.style.display = 'none';
    box.style.display = 'block';
    input.focus();
  };
  selectEl._lcReset = function() {
    box.style.display = 'none';
    selectEl.style.display = '';
    input.value = '';
  };

  selectEl.addEventListener('change', function() {
    if (selectEl.value === LC_OTHER) {
      selectEl.value = '';
      selectEl._lcEnter();
      fire();            // tell the page nothing is chosen yet
    }
  });

  input.addEventListener('input', function() {
    var v = input.value.replace(/\s+/g, ' ').trim();
    removeCustomOption();
    if (v) {
      var opt = document.createElement('option');
      opt.setAttribute('data-custom', '1');
      opt.value = v;
      opt.textContent = v;
      selectEl.appendChild(opt);
    }
    selectEl.value = v;
    fire();
  });

  back.addEventListener('click', function() {
    removeCustomOption();
    selectEl._lcReset();
    selectEl.value = '';
    fire();
  });
}

function lcAddOtherOption(selectEl, label) {
  var opt = document.createElement('option');
  opt.value = LC_OTHER;
  opt.textContent = label;
  selectEl.appendChild(opt);
}

window.populateUniversities = function(selectEl) {
  selectEl.innerHTML = '<option value="">Select university…</option>';
  var unis = Object.keys(window.NIGERIA_UNIVERSITIES).sort();
  unis.forEach(function(uni) {
    var opt = document.createElement('option');
    opt.value = uni;
    opt.textContent = uni;
    selectEl.appendChild(opt);
  });
};

window.populateFaculties = function(uniName, selectEl) {
  lcAttachCustom(selectEl, 'Type your faculty');
  selectEl._lcReset();
  selectEl.innerHTML = '<option value="">Select faculty…</option>';
  var uniData = window.NIGERIA_UNIVERSITIES[uniName];
  if (!uniData) { selectEl.disabled = true; return; }
  var names = Object.keys(uniData.faculties);
  // Computing is offered at every university
  if (names.indexOf('Faculty of Computing') === -1) names.push('Faculty of Computing');
  names.sort().forEach(function(fac) {
    var opt = document.createElement('option');
    opt.value = fac;
    opt.textContent = fac;
    selectEl.appendChild(opt);
  });
  lcAddOtherOption(selectEl, 'Other (type your faculty)');
  selectEl.disabled = false;
};

window.populateDepartments = function(uniName, facName, selectEl) {
  lcAttachCustom(selectEl, 'Type your department');
  selectEl._lcReset();
  selectEl.innerHTML = '<option value="">Select department…</option>';
  var uniData = window.NIGERIA_UNIVERSITIES[uniName];
  if (!uniData || !facName) { selectEl.disabled = true; return; }

  var depts = uniData.faculties[facName];
  if (!depts && facName === 'Faculty of Computing') depts = COMMON_FACULTIES['Faculty of Computing'];

  if (!depts) {
    // The student typed their own faculty, so the department is typed too
    selectEl.disabled = false;
    selectEl._lcEnter();
    return;
  }
  depts.slice().sort().forEach(function(dept) {
    var opt = document.createElement('option');
    opt.value = dept;
    opt.textContent = dept;
    selectEl.appendChild(opt);
  });
  lcAddOtherOption(selectEl, 'Other (type your department)');
  selectEl.disabled = false;
};

console.log('[LectureCast] Universities loaded:', Object.keys(window.NIGERIA_UNIVERSITIES).length);
