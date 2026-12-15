-- Seed the existing storefront catalogue once. Existing product records are never overwritten.
INSERT OR IGNORE INTO products(id,name,cat,emoji,retail,mrp,bulk,purchase,gst,moq,stock,hidden) VALUES
(0,'Foil Happy Birthday Banner, Gold (Pack of 12)','balloons','🎊',89,149,0,0,18,12,600,0),
(1,'Latex Balloons Metallic Assorted, 100 pcs','balloons','🎈',179,299,0,0,18,6,600,0),
(2,'Balloon Arch Garland Kit, 16 ft','balloons','🌈',349,599,0,0,18,6,600,0),
(3,'Acrylic Cake Topper Mix, Wedding & Birthday','toppers','🎂',59,120,0,0,18,24,600,0),
(4,'Rose Gold Glitter Cake Toppers (Set of 25)','toppers','✨',99,199,0,0,18,12,600,0),
(5,'Birthday Candles Spiral, 24 pcs','candles','🕯️',29,59,0,0,18,36,600,0),
(6,'Number Candles 0–9, Pearl Finish','candles','🔢',19,45,0,0,18,50,600,0),
(7,'Rainbow Sprinkles Jimmies, 1 kg','edible','🍬',260,399,0,0,18,10,600,0),
(8,'Edible Gold Leaf Flakes, 25 g','edible','🌟',449,799,0,0,18,6,600,0),
(9,'Fondant Ready-to-Roll, White, 1 kg','edible','🍥',190,285,0,0,18,12,600,0),
(10,'Cake Drum Board Silver, 10 inch (Pack of 20)','packaging','⚪',320,480,0,0,18,5,600,0),
(11,'Window Cake Box 10×10×5 in (Pack of 50)','packaging','📦',899,1399,0,0,18,2,600,0),
(12,'Photo Booth Props, Party Pack of 36','props','🥳',129,249,0,0,18,12,600,0),
(13,'Fairy Light Curtain Backdrop, 3 m','props','💡',249,449,0,0,18,10,600,0),
(14,'Piping Bags Disposable, 100 pcs','tools','🧁',149,249,0,0,18,10,600,0),
(15,'Nozzle Set Stainless Steel, 24 pcs with Coupler','tools','🔧',199,349,0,0,18,8,600,0);
