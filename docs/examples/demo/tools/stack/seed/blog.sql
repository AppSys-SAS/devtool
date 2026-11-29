CREATE TABLE IF NOT EXISTS posts (
  id int AUTO_INCREMENT PRIMARY KEY,
  title varchar(200) NOT NULL,
  body text NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id int AUTO_INCREMENT PRIMARY KEY,
  post_id int NOT NULL,
  author varchar(100) NOT NULL,
  body text NOT NULL,
  FOREIGN KEY (post_id) REFERENCES posts (id)
);
INSERT INTO posts (title, body)
SELECT * FROM (SELECT 'Welcome to the demo', 'A post of the blog database.') AS seed WHERE NOT EXISTS (SELECT 1 FROM posts);
INSERT INTO comments (post_id, author, body)
SELECT id, 'Grace', 'A first comment.' FROM posts WHERE NOT EXISTS (SELECT 1 FROM comments) LIMIT 1;
