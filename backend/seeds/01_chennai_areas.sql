-- Chennai localities (area centre points) used to locate help messages.
-- Coordinates: OpenStreetMap Nominatim search, Nov 2026 (data (c) OpenStreetMap contributors, ODbL).
-- Corrections: Ekkatuthangal, Guindy (railway station) and Sholinganallur (zone 15) re-queried;
-- Varadharajapuram dropped because the search matched the wrong place.
-- Tamil names and aliases were added by hand: have a Tamil speaker check them.

INSERT INTO chennai_areas (name, tamil_name, aliases, location)
SELECT v.name, v.tamil_name, v.aliases, ST_SetSRID(ST_MakePoint(v.lng, v.lat), 4326)::geography
FROM (VALUES
  ('Velachery', 'வேளச்சேரி', ARRAY['velacheri','velachery']::text[], 80.220918, 12.977261),
  ('Pallikaranai', 'பள்ளிக்கரணை', ARRAY['pallikaranai']::text[], 80.207769, 12.930475),
  ('Mudichur', 'முடிச்சூர்', ARRAY['mudichur']::text[], 80.068842, 12.914985),
  ('Tambaram', 'தாம்பரம்', ARRAY['tambaram']::text[], 80.117919, 12.925792),
  ('Perungudi', 'பெருங்குடி', ARRAY['perungudi','perungudy']::text[], 80.241805, 12.971024),
  ('Madipakkam', 'மடிப்பாக்கம்', ARRAY['madipakkam']::text[], 80.200129, 12.961135),
  ('Medavakkam', 'மேடவாக்கம்', ARRAY['medavakam','medavakkam']::text[], 80.187216, 12.920214),
  ('Keelkattalai', 'கீழ்க்கட்டளை', ARRAY['keelkattalai','keezhkattalai','kilkattalai']::text[], 80.185269, 12.954847),
  ('Nanganallur', 'நங்கநல்லூர்', ARRAY['nanganallur']::text[], 80.184902, 12.980124),
  ('Adambakkam', 'ஆதம்பாக்கம்', ARRAY['adambakkam']::text[], 80.209121, 12.982221),
  ('Saidapet', 'சைதாப்பேட்டை', ARRAY['saidapet','saidapettai']::text[], 80.223954, 13.020817),
  ('Kotturpuram', 'கோட்டூர்புரம்', ARRAY['kotturpuram']::text[], 80.243551, 13.019370),
  ('Adyar', 'அடையாறு', ARRAY['adayar','adyar']::text[], 80.257779, 13.006450),
  ('Besant Nagar', 'பெசன்ட் நகர்', ARRAY['besant nagar','besantnagar','elliots beach']::text[], 80.268226, 12.999691),
  ('Thiruvanmiyur', 'திருவான்மியூர்', ARRAY['thiruvanmiyur']::text[], 80.264421, 12.985895),
  ('Mylapore', 'மயிலாப்பூர்', ARRAY['mylapore','mylapur']::text[], 80.270017, 13.031647),
  ('T. Nagar', 'தியாகராய நகர்', ARRAY['t nagar','t.nagar','thiyagaraya nagar','thyagaraya nagar','tnagar']::text[], 80.233579, 13.038595),
  ('Ashok Nagar', 'அசோக் நகர்', ARRAY['ashok nagar']::text[], 80.214570, 13.035927),
  ('K. K. Nagar', 'கே.கே. நகர்', ARRAY['k k nagar','k.k.nagar','kk nagar']::text[], 80.202980, 13.040797),
  ('Kodambakkam', 'கோடம்பாக்கம்', ARRAY['kodambakkam']::text[], 80.224283, 13.049207),
  ('Vadapalani', 'வடபழனி', ARRAY['vadapalani']::text[], 80.212677, 13.052645),
  ('Guindy', 'கிண்டி', ARRAY['guindy']::text[], 80.213130, 13.008040),
  ('Ekkatuthangal', 'ஈக்காட்டுத்தாங்கல்', ARRAY['ekkaduthangal','ekkattuthangal','ekkatuthangal']::text[], 80.206550, 13.024240),
  ('Ramapuram', 'ராமாபுரம்', ARRAY['ramapuram']::text[], 80.178914, 13.031419),
  ('Porur', 'போரூர்', ARRAY['porur']::text[], 80.158286, 13.032458),
  ('Valasaravakkam', 'வளசரவாக்கம்', ARRAY['valasaravakkam']::text[], 80.175212, 13.043023),
  ('Manapakkam', 'மணப்பாக்கம்', ARRAY['manapakkam']::text[], 80.174493, 13.014753),
  ('Nungambakkam', 'நுங்கம்பாக்கம்', ARRAY['nungambakkam']::text[], 80.240487, 13.062063),
  ('Egmore', 'எழும்பூர்', ARRAY['egmore','ezhumbur']::text[], 80.257691, 13.072832),
  ('Royapettah', 'ராயப்பேட்டை', ARRAY['royapettah']::text[], 80.263971, 13.055472),
  ('Triplicane', 'திருவல்லிக்கேணி', ARRAY['thiruvallikeni','triplicane']::text[], 80.275070, 13.060429),
  ('Anna Nagar', 'அண்ணா நகர்', ARRAY['anna nagar']::text[], 80.207340, 13.088249),
  ('Koyambedu', 'கோயம்பேடு', ARRAY['koyambedu']::text[], 80.199809, 13.071519),
  ('Kilpauk', 'கீழ்ப்பாக்கம்', ARRAY['keelpakkam','kilpauk']::text[], 80.237986, 13.083215),
  ('Perambur', 'பெரம்பூர்', ARRAY['perambur']::text[], 80.242016, 13.112724),
  ('Kolathur', 'கொளத்தூர்', ARRAY['kolathur']::text[], 80.212885, 13.123655),
  ('Vyasarpadi', 'வியாசர்பாடி', ARRAY['vyasarpadi']::text[], 80.258722, 13.113047),
  ('Tondiarpet', 'தண்டையார்பேட்டை', ARRAY['thandaiyarpet','tondiarpet','tondiarpettai']::text[], 80.281924, 13.127520),
  ('Ennore', 'எண்ணூர்', ARRAY['ennore']::text[], 80.324113, 13.223323),
  ('Ambattur', 'அம்பத்தூர்', ARRAY['ambattur']::text[], 80.163959, 13.105565),
  ('Chromepet', 'குரோம்பேட்டை', ARRAY['chromepet','chrompet']::text[], 80.141168, 12.952190),
  ('Pammal', 'பம்மல்', ARRAY['pammal']::text[], 80.136365, 12.976231),
  ('Selaiyur', 'சேலையூர்', ARRAY['selaiyoor','selaiyur']::text[], 80.137954, 12.917811),
  ('Sholinganallur', 'சோழிங்கநல்லூர்', ARRAY['sholinganallur']::text[], 80.230680, 12.898140),
  ('Thoraipakkam', 'துரைப்பாக்கம்', ARRAY['thoraipakkam','thuraipakkam']::text[], 80.240710, 12.950193),
  ('Jafferkhanpet', 'ஜாபர்கான்பேட்டை', ARRAY['jafarkhanpet','jafferkhanpet']::text[], 80.205420, 13.029950),
  ('Kundrathur', 'குன்றத்தூர்', ARRAY['kundrathur']::text[], 80.097311, 12.995770)
) AS v(name, tamil_name, aliases, lng, lat)
ON CONFLICT (name) DO UPDATE SET
  tamil_name = EXCLUDED.tamil_name,
  aliases = EXCLUDED.aliases,
  location = EXCLUDED.location;
