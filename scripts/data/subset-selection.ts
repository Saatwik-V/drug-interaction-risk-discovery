/**
 * Which DDInter drugs go into the public demo subset, and how each is labelled.
 *
 * SELECTION RULE (name based, applied by scripts/data/build-ddinter-subset.ts):
 *   A drug is included when its generic name appears in the list below. The list is a hand-written
 *   roster of widely used, well-known generic medicines (the sort of drugs found on essential-medicine
 *   lists and in everyday primary-care, cardiology, diabetes, psychiatry, infection and pain practice),
 *   written from general knowledge. It is a *name* list: no interaction
 *   data, severity or mechanism is taken from anywhere but DDInter. A name must match a DDInter drug name
 *   exactly (case-insensitive); names that DDInter does not contain are reported by the build and left out.
 *   Every DDInter pair whose BOTH drugs are in the roster is kept with DDInter's own severity.
 *
 * CLASS LABELS are plain general-knowledge pharmacological class names written for this demo. They are
 * NOT taken from DDInter, MecDDI or any other dataset. Keep them coarse and uncontroversial.
 */
export const ROSTER: Record<string, string[]> = {
  'Anticoagulants': ['warfarin', 'heparin', 'enoxaparin', 'dalteparin', 'fondaparinux'],
  'Direct oral anticoagulants': ['apixaban', 'rivaroxaban', 'edoxaban'],
  'Platelet aggregation inhibitors': ['acetylsalicylic acid', 'clopidogrel', 'prasugrel', 'ticagrelor', 'dipyridamole', 'cilostazol'],
  'NSAIDs': ['ibuprofen', 'naproxen', 'diclofenac', 'celecoxib', 'meloxicam', 'indomethacin', 'ketorolac', 'piroxicam', 'nabumetone'],
  'Analgesics, non-opioid': ['acetaminophen'],
  'Opioid analgesics': ['tramadol', 'morphine', 'oxycodone', 'codeine', 'fentanyl', 'hydromorphone', 'methadone', 'buprenorphine', 'tapentadol'],
  'Antiarrhythmics': ['amiodarone', 'dronedarone', 'sotalol', 'flecainide', 'propafenone', 'lidocaine', 'quinidine', 'dofetilide'],
  'Cardiac glycosides': ['digoxin'],
  'Statins (HMG-CoA reductase inhibitors)': ['simvastatin', 'atorvastatin', 'rosuvastatin', 'pravastatin', 'lovastatin', 'fluvastatin', 'pitavastatin'],
  'Lipid-lowering agents': ['ezetimibe', 'fenofibrate', 'gemfibrozil', 'niacin'],
  'Beta blockers': ['metoprolol', 'atenolol', 'propranolol', 'bisoprolol', 'carvedilol', 'nebivolol', 'labetalol', 'nadolol'],
  'ACE inhibitors': ['lisinopril', 'enalapril', 'ramipril', 'captopril', 'perindopril', 'benazepril', 'quinapril'],
  'Angiotensin II receptor blockers': ['losartan', 'valsartan', 'irbesartan', 'telmisartan', 'olmesartan'],
  'Calcium channel blockers': ['amlodipine', 'nifedipine', 'diltiazem', 'verapamil', 'felodipine'],
  'Thiazide and related diuretics': ['hydrochlorothiazide', 'indapamide'],
  'Loop diuretics': ['furosemide', 'torasemide', 'bumetanide'],
  'Potassium-sparing diuretics': ['spironolactone', 'eplerenone', 'amiloride', 'triamterene'],
  'Other antihypertensives': ['clonidine', 'hydralazine', 'doxazosin', 'prazosin', 'methyldopa', 'minoxidil'],
  'Nitrates and antianginals': ['isosorbide mononitrate', 'isosorbide dinitrate', 'nitroglycerin', 'ranolazine', 'ivabradine'],
  'Heart failure agents': ['sacubitril'],
  'PDE5 inhibitors': ['sildenafil', 'tadalafil', 'vardenafil'],
  'Biguanides': ['metformin'],
  'Sulfonylureas': ['glimepiride', 'glipizide', 'glyburide'],
  'Thiazolidinediones': ['pioglitazone', 'rosiglitazone'],
  'DPP-4 inhibitors': ['sitagliptin', 'saxagliptin', 'linagliptin'],
  'SGLT2 inhibitors': ['empagliflozin', 'dapagliflozin', 'canagliflozin'],
  'GLP-1 receptor agonists': ['liraglutide', 'semaglutide', 'exenatide', 'dulaglutide'],
  'Insulins': ['insulin glargine', 'insulin aspart (aspart)', 'insulin lispro', 'insulin detemir'],
  'Meglitinides': ['repaglinide', 'nateglinide'],
  'Thyroid agents': ['levothyroxine', 'liothyronine', 'methimazole', 'propylthiouracil'],
  'Corticosteroids': ['prednisone', 'prednisolone', 'dexamethasone', 'hydrocortisone', 'methylprednisolone', 'fludrocortisone', 'budesonide'],
  'Proton pump inhibitors': ['omeprazole', 'esomeprazole', 'lansoprazole', 'pantoprazole', 'rabeprazole'],
  'H2 receptor antagonists': ['famotidine', 'ranitidine', 'cimetidine'],
  'Gastrointestinal agents': ['metoclopramide', 'ondansetron', 'sucralfate', 'misoprostol', 'loperamide', 'mesalazine'],
  'SSRI antidepressants': ['fluoxetine', 'sertraline', 'paroxetine', 'citalopram', 'escitalopram', 'fluvoxamine'],
  'SNRI antidepressants': ['venlafaxine', 'duloxetine', 'desvenlafaxine'],
  'Tricyclic antidepressants': ['amitriptyline', 'nortriptyline', 'imipramine', 'clomipramine', 'doxepin'],
  'Atypical antidepressants': ['mirtazapine', 'bupropion', 'trazodone', 'vortioxetine'],
  'MAO inhibitors': ['phenelzine', 'tranylcypromine', 'selegiline'],
  'Mood stabilizers': ['lithium carbonate'],
  'Atypical antipsychotics': ['quetiapine', 'olanzapine', 'risperidone', 'aripiprazole', 'clozapine', 'ziprasidone', 'paliperidone', 'lurasidone'],
  'Typical antipsychotics': ['haloperidol', 'chlorpromazine', 'fluphenazine'],
  'Benzodiazepines': ['diazepam', 'lorazepam', 'alprazolam', 'clonazepam', 'midazolam', 'temazepam'],
  'Sedative-hypnotics': ['zolpidem', 'zopiclone', 'melatonin'],
  'Anticonvulsants': ['phenytoin', 'carbamazepine', 'valproic acid', 'lamotrigine', 'levetiracetam', 'topiramate', 'phenobarbital', 'oxcarbazepine', 'lacosamide'],
  'Gabapentinoids': ['gabapentin', 'pregabalin'],
  'Antiparkinson agents': ['levodopa', 'pramipexole', 'ropinirole', 'entacapone', 'amantadine', 'rasagiline'],
  'Cholinesterase inhibitors': ['donepezil', 'rivastigmine', 'galantamine'],
  'Other CNS agents': ['memantine', 'methylphenidate', 'atomoxetine', 'naltrexone', 'buspirone', 'hydroxyzine', 'modafinil'],
  'Triptans': ['sumatriptan', 'rizatriptan', 'zolmitriptan'],
  'Muscle relaxants': ['baclofen', 'tizanidine', 'cyclobenzaprine', 'methocarbamol'],
  'Penicillin antibiotics': ['amoxicillin', 'ampicillin', 'benzylpenicillin', 'piperacillin', 'cloxacillin'],
  'Cephalosporin antibiotics': ['cephalexin', 'cefuroxime', 'ceftriaxone', 'cefazolin', 'cefixime', 'cefepime'],
  'Macrolide antibiotics': ['clarithromycin', 'azithromycin', 'erythromycin'],
  'Fluoroquinolone antibiotics': ['ciprofloxacin', 'levofloxacin', 'moxifloxacin', 'ofloxacin'],
  'Tetracycline antibiotics': ['doxycycline', 'minocycline', 'tetracycline'],
  'Sulfonamide antibiotics': ['sulfamethoxazole', 'trimethoprim'],
  'Other antibacterials': ['metronidazole', 'clindamycin', 'vancomycin', 'gentamicin', 'linezolid', 'nitrofurantoin', 'meropenem', 'rifampicin', 'isoniazid', 'ethambutol', 'pyrazinamide'],
  'Azole antifungals': ['fluconazole', 'itraconazole', 'ketoconazole', 'voriconazole', 'posaconazole'],
  'Other antifungals': ['terbinafine', 'nystatin', 'amphotericin b'],
  'Antivirals': ['acyclovir', 'valaciclovir', 'oseltamivir', 'ritonavir', 'lopinavir', 'efavirenz', 'lamivudine', 'zidovudine', 'atazanavir', 'darunavir', 'dolutegravir', 'raltegravir'],
  'Antimalarials and antiparasitics': ['chloroquine', 'hydroxychloroquine', 'mefloquine', 'ivermectin', 'albendazole'],
  'Immunosuppressants': ['cyclosporine', 'tacrolimus', 'mycophenolate mofetil', 'azathioprine', 'sirolimus', 'methotrexate', 'leflunomide'],
  'Oncology agents (oral, common)': ['tamoxifen', 'anastrozole', 'letrozole', 'capecitabine', 'imatinib', 'cyclophosphamide'],
  'Gout agents': ['allopurinol', 'colchicine', 'febuxostat', 'probenecid'],
  'Bone and calcium agents': ['alendronic acid', 'calcitriol', 'raloxifene'],
  'Hormonal agents': ['estradiol', 'medroxyprogesterone acetate', 'finasteride', 'testosterone', 'norethisterone', 'levonorgestrel', 'ethinylestradiol'],
  'Urological agents': ['tamsulosin', 'oxybutynin', 'tolterodine', 'solifenacin', 'dutasteride'],
  'Respiratory agents': ['salbutamol', 'salmeterol', 'formoterol', 'tiotropium', 'ipratropium', 'montelukast', 'theophylline', 'fluticasone', 'cetirizine', 'loratadine', 'fexofenadine', 'diphenhydramine', 'chlorpheniramine', 'pseudoephedrine'],
  'Electrolytes and vitamins': ['potassium chloride', 'sodium bicarbonate', 'folic acid', 'ferrous sulfate anhydrous', 'calcium carbonate', 'magnesium sulfate', 'cyanocobalamin'],
  'Antidotes and miscellaneous': ['naloxone', 'flumazenil', 'atropine', 'epinephrine', 'dopamine', 'norepinephrine'],
};

/** The ten drugs of the original demo. They must be in the subset and keep ids 1..10 in this order. */
export const ORIGINAL_TEN = [
  'warfarin', 'acetylsalicylic acid', 'ibuprofen', 'amiodarone', 'simvastatin',
  'clarithromycin', 'metoprolol', 'lisinopril', 'fluoxetine', 'tramadol',
] as const;

/** Common name shown in the demo where DDInter uses a different (still correct) name. The DDInter name is kept in the provenance. */
export const DISPLAY_NAME: Record<string, string> = { 'acetylsalicylic acid': 'aspirin' };
